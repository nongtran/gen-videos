from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from english_video_py.models import RenderedOverlays, Storyboard
from english_video_py.renderer.overlay_templates import (
    render_header_html,
    render_scene1_hook_html,
    render_scene2_example_html,
    render_scene3_tip_html,
)


class PersistentOverlayRenderer:
    """Renders 1080x1920 RGBA PNG overlays using a single persistent headless Chrome instance.

    Playwright's sync API is bound to its owning thread. Running all Playwright operations on a
    dedicated single-worker ThreadPoolExecutor guarantees 100% thread-safety while keeping one
    Chrome process warm across all 4 overlays and across every video in a batch.
    """

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="overlay-pw")
        self._pw = None
        self._browser = None
        self._context = None
        self._page = None

    def _ensure_page_on_worker(self):
        if self._page is not None:
            return self._page
        from playwright.sync_api import sync_playwright

        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(channel="chrome", headless=True)
        self._context = self._browser.new_context(
            viewport={"width": 1080, "height": 1920},
            device_scale_factor=1,
        )
        self._page = self._context.new_page()
        return self._page

    def _render_on_worker(self, storyboard: Storyboard, overlays_dir: Path) -> RenderedOverlays:
        page = self._ensure_page_on_worker()
        outputs = RenderedOverlays(
            header=str(overlays_dir / "header.png"),
            scene1=str(overlays_dir / "scene-1-hook.png"),
            scene2=str(overlays_dir / "scene-2-example.png"),
            scene3=str(overlays_dir / "scene-3-tip.png"),
        )
        tasks = [
            (render_header_html(storyboard), outputs.header),
            (render_scene1_hook_html(storyboard), outputs.scene1),
            (render_scene2_example_html(storyboard), outputs.scene2),
            (render_scene3_tip_html(storyboard), outputs.scene3),
        ]
        for html_content, out_path in tasks:
            page.set_content(html_content, wait_until="load")
            page.screenshot(path=out_path, omit_background=True, type="png")
        return outputs

    def render_storyboard_overlays(self, storyboard: Storyboard, job_dir: Path) -> RenderedOverlays:
        overlays_dir = job_dir / "overlays"
        overlays_dir.mkdir(parents=True, exist_ok=True)
        return self._executor.submit(self._render_on_worker, storyboard, overlays_dir).result()

    def _close_on_worker(self) -> None:
        try:
            if self._context is not None:
                self._context.close()
        finally:
            self._context = None
            self._page = None
            try:
                if self._browser is not None:
                    self._browser.close()
            finally:
                self._browser = None
                if self._pw is not None:
                    self._pw.stop()
                self._pw = None

    def close(self) -> None:
        try:
            self._executor.submit(self._close_on_worker).result(timeout=15)
        finally:
            self._executor.shutdown(wait=True)
