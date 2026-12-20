from __future__ import annotations

import argparse
import sys
from pathlib import Path

from english_video_py.config import (
    load_config,
    parse_compose_mode,
    parse_video_encoder,
    parse_video_provider,
)
from english_video_py.media.image_generator import check_local_environment
from english_video_py.models import CEFRLevel, StageTelemetry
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

    return parser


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

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
