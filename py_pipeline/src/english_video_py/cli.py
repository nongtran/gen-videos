from __future__ import annotations

import argparse
import sys
from pathlib import Path

from english_video_py.config import (
    load_config,
    parse_compose_mode,
    parse_conv_group_size,
    parse_video_encoder,
    parse_video_provider,
)
from english_video_py.conversation_grouper import (
    VocabGroupPack,
    build_conversation_groups,
    build_manual_group,
)
from english_video_py.media.image_generator import check_local_environment
from english_video_py.models import CEFRLevel, StageTelemetry
from english_video_py.pipeline.conversation_runner import (
    GenerateConversationOptions,
    plan_conversation_pack,
    run_conversation_compose_only_job,
    run_conversation_generate_job,
)
from english_video_py.pipeline.conversation_state_store import resolve_existing_conversation_job
from english_video_py.pipeline.runner import (
    GenerateJobOptions,
    PipelineSession,
    write_telemetry_json,
)
from english_video_py.vocab_loader import filter_vocab, load_all_vocab


def _parse_level(raw: str | None) -> CEFRLevel | None:
    if not raw:
        return None
    upper = raw.strip().upper()
    if upper not in ("A1", "A2", "B1", "B2", "C1"):
        raise ValueError(f'Invalid CEFR level "{raw}". Allowed: A1, A2, B1, B2, C1.')
    return upper  # type: ignore[return-value]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="english-video-py",
        description="Python 9:16 20s English Vocab Spotlight video generation pipeline",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # check-env
    sub.add_parser("check-env", help="Verify in-process mflux, kokoro-onnx, ffmpeg, and ffprobe")

    # list
    p_list = sub.add_parser("list", help="List available vocabulary items")
    p_list.add_argument("--level")
    p_list.add_argument("--topic")
    p_list.add_argument("--file")
    p_list.add_argument("--word")
    p_list.add_argument("--limit", type=int, default=20)
    p_list.add_argument("--offset", type=int, default=0)

    # plan
    p_plan = sub.add_parser("plan", help="Generate storyboard.json, prompts.txt, metadata.json")
    p_plan.add_argument("--id", dest="vocab_id")
    p_plan.add_argument("--word")
    p_plan.add_argument("--level")
    p_plan.add_argument("--topic")
    p_plan.add_argument("--file")
    p_plan.add_argument("--limit", type=int, default=1)
    p_plan.add_argument("--no-ai-prompts", action="store_true")
    p_plan.add_argument("--output-dir")

    # generate
    p_gen = sub.add_parser("generate", help="Run end-to-end 20s 9:16 video generation")
    p_gen.add_argument("--id", dest="vocab_id", help="Single vocab ID or comma-separated list of IDs")
    p_gen.add_argument("--word", help="Single word or comma-separated list of words")
    p_gen.add_argument("--level")
    p_gen.add_argument("--topic")
    p_gen.add_argument("--file")
    p_gen.add_argument("--limit", type=int, default=1)
    p_gen.add_argument("--offset", type=int, default=0)
    p_gen.add_argument("--provider", help="local-image | gemini-image | mock")
    p_gen.add_argument("--mock-flow", action="store_true")
    p_gen.add_argument("--mock-tts", action="store_true")
    p_gen.add_argument("--no-ai-prompts", action="store_true")
    p_gen.add_argument("--force", action="store_true")
    p_gen.add_argument("--encoder", choices=["libx264", "videotoolbox"])
    p_gen.add_argument("--compose-mode", choices=["standard", "single-pass"])
    p_gen.add_argument("--no-parallel", action="store_true", help="Disable GPU/CPU stage overlapping")
    p_gen.add_argument("--output-dir", help="Override OUTPUT_DIR")
    p_gen.add_argument("--telemetry-out", help="Write per-stage JSON telemetry to path")
    p_gen.add_argument(
        "--max-consecutive-failures",
        type=int,
        default=3,
        help="Abort batch after N consecutive failures",
    )

    # compose
    p_comp = sub.add_parser("compose", help="Re-render overlays and re-compose final.mp4")
    p_comp.add_argument("--id", dest="vocab_id")
    p_comp.add_argument("--word")
    p_comp.add_argument("--mock-tts", action="store_true")
    p_comp.add_argument("--force-tts", action="store_true")
    p_comp.add_argument("--encoder", choices=["libx264", "videotoolbox"])
    p_comp.add_argument("--output-dir")
    p_comp.add_argument("--telemetry-out")

    # conversation
    p_conv = sub.add_parser(
        "conversation",
        help="Real Daily Conversation 9:16 short video pipeline (3-5 vocab words per episode)",
    )
    conv_sub = p_conv.add_subparsers(dest="conv_command", required=True)

    pc_list = conv_sub.add_parser("list", help="List auto-grouped 3-5 word conversation packs")
    pc_list.add_argument("--level")
    pc_list.add_argument("--topic")
    pc_list.add_argument("--file")
    pc_list.add_argument("--journey")
    pc_list.add_argument("--group-size", type=int)
    pc_list.add_argument("--limit", type=int, default=20)
    pc_list.add_argument("--offset", type=int, default=0)
    pc_list.add_argument("--output-dir")

    pc_plan = conv_sub.add_parser("plan", help="Plan conversation storyboard.json, script.txt, metadata.json")
    pc_plan.add_argument("--id", dest="conv_id")
    pc_plan.add_argument("--words", help="Comma-separated words for a custom conversation pack")
    pc_plan.add_argument("--ids", dest="vocab_ids", help="Comma-separated vocab IDs for a custom pack")
    pc_plan.add_argument("--level")
    pc_plan.add_argument("--topic")
    pc_plan.add_argument("--file")
    pc_plan.add_argument("--journey")
    pc_plan.add_argument("--group-size", type=int)
    pc_plan.add_argument("--limit", type=int, default=1)
    pc_plan.add_argument("--offset", type=int, default=0)
    pc_plan.add_argument("--no-ai-prompts", action="store_true")
    pc_plan.add_argument("--voice-a")
    pc_plan.add_argument("--voice-b")
    pc_plan.add_argument("--output-dir")

    pc_gen = conv_sub.add_parser("generate", help="Generate end-to-end 30-45s Daily Conversation video(s)")
    pc_gen.add_argument("--id", dest="conv_id")
    pc_gen.add_argument("--words", help="Comma-separated words for a custom conversation pack")
    pc_gen.add_argument("--ids", dest="vocab_ids", help="Comma-separated vocab IDs for a custom pack")
    pc_gen.add_argument("--level")
    pc_gen.add_argument("--topic")
    pc_gen.add_argument("--file")
    pc_gen.add_argument("--journey")
    pc_gen.add_argument("--group-size", type=int)
    pc_gen.add_argument("--limit", type=int, default=1)
    pc_gen.add_argument("--offset", type=int, default=0)
    pc_gen.add_argument("--provider", help="local-image | gemini-image | mock")
    pc_gen.add_argument("--mock-flow", action="store_true")
    pc_gen.add_argument("--mock-tts", action="store_true")
    pc_gen.add_argument("--no-ai-prompts", action="store_true")
    pc_gen.add_argument("--voice-a")
    pc_gen.add_argument("--voice-b")
    pc_gen.add_argument("--force", action="store_true")
    pc_gen.add_argument("--encoder", choices=["libx264", "videotoolbox"])
    pc_gen.add_argument("--no-parallel", action="store_true")
    pc_gen.add_argument("--output-dir")
    pc_gen.add_argument("--telemetry-out")
    pc_gen.add_argument("--max-consecutive-failures", type=int, default=3)

    pc_comp = conv_sub.add_parser("compose", help="Re-render overlays/TTS and re-compose final.mp4")
    pc_comp.add_argument("--id", dest="conv_id", required=True)
    pc_comp.add_argument("--mock-tts", action="store_true")
    pc_comp.add_argument("--force-tts", action="store_true")
    pc_comp.add_argument("--encoder", choices=["libx264", "videotoolbox"])
    pc_comp.add_argument("--output-dir")
    pc_comp.add_argument("--telemetry-out")

    return parser


def _select_conversation_packs(all_items, args, default_group_size: int) -> list[VocabGroupPack]:
    words_raw = getattr(args, "words", None)
    vocab_ids_raw = getattr(args, "vocab_ids", None)
    if words_raw or vocab_ids_raw:
        words = [x.strip() for x in (words_raw or "").split(",") if x.strip()]
        vids = [x.strip() for x in (vocab_ids_raw or "").split(",") if x.strip()]
        return [build_manual_group(all_items, words=words, vocab_ids=vids)]

    group_size = (
        parse_conv_group_size(str(args.group_size), default_group_size)
        if getattr(args, "group_size", None)
        else default_group_size
    )
    return build_conversation_groups(
        all_items,
        group_size=group_size,
        level=_parse_level(getattr(args, "level", None)),
        topic=getattr(args, "topic", None),
        file=getattr(args, "file", None),
        journey_id=getattr(args, "journey", None),
        conversation_id=getattr(args, "conv_id", None),
        offset=getattr(args, "offset", 0),
        limit=getattr(args, "limit", None),
    )


def _select_vocab_items(all_items, args):
    # Support comma-separated --id or --word for deterministic multi-video batch benchmarks
    if getattr(args, "vocab_id", None) and "," in args.vocab_id:
        ids = [x.strip() for x in args.vocab_id.split(",") if x.strip()]
        selected = []
        for vid in ids:
            matches = filter_vocab(all_items, vocab_id=vid, limit=1)
            selected.extend(matches)
        return selected

    if getattr(args, "word", None) and "," in args.word:
        words = [x.strip() for x in args.word.split(",") if x.strip()]
        selected = []
        for w in words:
            matches = filter_vocab(all_items, word=w, limit=1)
            selected.extend(matches)
        return selected

    return filter_vocab(
        all_items,
        vocab_id=getattr(args, "vocab_id", None),
        word=getattr(args, "word", None),
        level=_parse_level(getattr(args, "level", None)),
        topic=getattr(args, "topic", None),
        file=getattr(args, "file", None),
        offset=getattr(args, "offset", 0),
        limit=getattr(args, "limit", None),
    )


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "check-env":
        status = check_local_environment()
        for k, v in status.items():
            print(f"  {k}: {v}")
        return 0 if status["ok"] else 1

    config = load_config(output_dir_override=getattr(args, "output_dir", None))

    if args.command == "list":
        loaded = load_all_vocab(config.resources_dir)
        filtered = filter_vocab(
            loaded.items,
            word=args.word,
            level=_parse_level(args.level),
            topic=args.topic,
            file=args.file,
            offset=args.offset,
            limit=args.limit,
        )
        print(f"Loaded {len(loaded.items)} vocab items from {loaded.files_scanned} files. Showing {len(filtered)}:\n")
        for item in filtered:
            print(f"[{item.level}] {item.word:<22} {item.ipa:<24} | {item.meaning_vi} ({item.id})")
        return 0

    if args.command == "plan":
        loaded = load_all_vocab(config.resources_dir)
        selected = _select_vocab_items(loaded.items, args)
        if not selected:
            print("No matching vocabulary items found.", file=sys.stderr)
            return 1
        with PipelineSession(config) as session:
            for vocab in selected:
                sb, job_dir, _ = session.plan_single_vocab(
                    vocab, use_gemini_prompts=not args.no_ai_prompts
                )
                print(f"✓ Planned [{sb.prompt_source}]: {vocab.word} -> {job_dir}")
        return 0

    if args.command == "generate":
        loaded = load_all_vocab(config.resources_dir)
        selected = _select_vocab_items(loaded.items, args)
        if not selected:
            print("No matching vocabulary items found.", file=sys.stderr)
            return 1

        provider = parse_video_provider(args.provider) if args.provider else None
        encoder = parse_video_encoder(args.encoder) if args.encoder else None
        compose_mode = parse_compose_mode(args.compose_mode) if args.compose_mode else None

        max_consecutive = max(1, int(args.max_consecutive_failures))
        telemetry_records: list[StageTelemetry] = []
        failures = 0
        consecutive_failures = 0
        with PipelineSession(config) as session:
            for vocab in selected:
                try:
                    _, tel = session.run_generate_job(
                        vocab,
                        GenerateJobOptions(
                            video_provider=provider,
                            mock_flow=bool(args.mock_flow),
                            mock_tts=bool(args.mock_tts),
                            use_gemini_prompts=not args.no_ai_prompts,
                            force=bool(args.force),
                            encoder=encoder,
                            compose_mode=compose_mode,
                            parallel_stages=False if args.no_parallel else None,
                        ),
                    )
                    telemetry_records.append(tel)
                    consecutive_failures = 0
                except Exception as err:
                    failures += 1
                    consecutive_failures += 1
                    print(f"[error] Failed on {vocab.word} ({vocab.id}): {err}", file=sys.stderr)
                    if consecutive_failures >= max_consecutive:
                        print(
                            f"[abort] Stopping batch after {consecutive_failures} consecutive failures.",
                            file=sys.stderr,
                        )
                        break

        if args.telemetry_out:
            write_telemetry_json(Path(args.telemetry_out), telemetry_records)
        return 1 if failures > 0 else 0

    if args.command == "compose":
        target_id = args.vocab_id
        if not target_id and args.word:
            loaded = load_all_vocab(config.resources_dir)
            matches = filter_vocab(loaded.items, word=args.word, limit=1)
            target_id = matches[0].id if matches else None
        if not target_id:
            print("Provide --id <vocabId> or --word <word>.", file=sys.stderr)
            return 1

        encoder = parse_video_encoder(args.encoder) if args.encoder else None
        with PipelineSession(config) as session:
            _, tel = session.run_compose_only_job(
                target_id,
                mock_tts=bool(args.mock_tts),
                force_tts=bool(args.force_tts),
                encoder=encoder,
            )
        if args.telemetry_out:
            write_telemetry_json(Path(args.telemetry_out), [tel])
        return 0

    if args.command == "conversation":
        if args.conv_command == "list":
            loaded = load_all_vocab(config.resources_dir)
            packs = _select_conversation_packs(loaded.items, args, config.conv_group_size)
            print(
                f"Grouped {len(loaded.items)} vocab items -> showing {len(packs)} Daily Conversation pack(s):\n"
            )
            for pack in packs:
                resolved = resolve_existing_conversation_job(config.output_dir, pack.conversation_id)
                status = resolved[1].status if resolved else "pending"
                print(
                    f"[{pack.level}] {pack.conversation_id:<36} ({status:<9}) | "
                    f"{pack.topic} -> {', '.join(pack.words)}"
                )
            return 0

        if args.conv_command == "plan":
            loaded = load_all_vocab(config.resources_dir)
            packs = _select_conversation_packs(loaded.items, args, config.conv_group_size)
            if not packs:
                print("No matching conversation packs found.", file=sys.stderr)
                return 1
            with PipelineSession(config) as session:
                for pack in packs:
                    sb, job_dir, _ = plan_conversation_pack(
                        session,
                        pack,
                        use_gemini_prompts=not args.no_ai_prompts,
                        voice_a_override=args.voice_a,
                        voice_b_override=args.voice_b,
                    )
                    print(
                        f"✓ Planned [{sb.prompt_source}]: {sb.conversation_id} "
                        f"({len(sb.turns)} turns, ~{sb.total_duration_sec:.1f}s) -> {job_dir}"
                    )
            return 0

        if args.conv_command == "generate":
            loaded = load_all_vocab(config.resources_dir)
            packs = _select_conversation_packs(loaded.items, args, config.conv_group_size)
            if not packs:
                print("No matching conversation packs found.", file=sys.stderr)
                return 1
            provider = parse_video_provider(args.provider) if args.provider else None
            encoder = parse_video_encoder(args.encoder) if args.encoder else None
            max_consecutive = max(1, int(args.max_consecutive_failures))
            telemetry_records: list[StageTelemetry] = []
            failures = 0
            consecutive_failures = 0
            with PipelineSession(config) as session:
                for pack in packs:
                    try:
                        _, tel = run_conversation_generate_job(
                            session,
                            pack,
                            GenerateConversationOptions(
                                video_provider=provider,
                                mock_flow=bool(args.mock_flow),
                                mock_tts=bool(args.mock_tts),
                                use_gemini_prompts=not args.no_ai_prompts,
                                force=bool(args.force),
                                encoder=encoder,
                                parallel_stages=False if args.no_parallel else None,
                                voice_a_override=args.voice_a,
                                voice_b_override=args.voice_b,
                            ),
                        )
                        telemetry_records.append(tel)
                        consecutive_failures = 0
                    except Exception as err:
                        failures += 1
                        consecutive_failures += 1
                        print(f"[error] Failed on {pack.conversation_id}: {err}", file=sys.stderr)
                        if consecutive_failures >= max_consecutive:
                            print(
                                f"[abort] Stopping batch after {consecutive_failures} consecutive failures.",
                                file=sys.stderr,
                            )
                            break
            if args.telemetry_out:
                write_telemetry_json(Path(args.telemetry_out), telemetry_records)
            return 1 if failures > 0 else 0

        if args.conv_command == "compose":
            encoder = parse_video_encoder(args.encoder) if args.encoder else None
            with PipelineSession(config) as session:
                _, tel = run_conversation_compose_only_job(
                    session,
                    args.conv_id,
                    mock_tts=bool(args.mock_tts),
                    force_tts=bool(args.force_tts),
                    encoder=encoder,
                )
            if args.telemetry_out:
                write_telemetry_json(Path(args.telemetry_out), [tel])
            return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
