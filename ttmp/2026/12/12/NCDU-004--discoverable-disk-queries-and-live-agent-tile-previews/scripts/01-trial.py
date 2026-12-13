"""Run via tmux from repository root. Uses Desktop's browser handoff.
Creates a real thread and uses Auto. Never print links or raw rows.
"""

from pathlib import Path
from playwright.sync_api import sync_playwright
import sys
import time

trials = {
    "cleanup": [
        "Can you make me a little browsing tile for the ten biggest node_modules and .venv folders? Show their full paths, allocated space, file counts and when a file inside last changed. Leave it as a preview.",
        "Can you narrow that to just the two largest exact paths from that list, and show the newest file in each?",
    ],
    "types": [
        "I want a table tile showing the biggest file extensions by allocated space, with file counts. Just show the top five. Do not save anything.",
    ],
    "help": [
        "What is the difference between choosing exact folders and everything underneath one? Please check the built-in help and show a working example with two exact folders.",
    ],
}
login = Path("private-app/state/login.html").resolve()
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=sys.argv[2] if len(sys.argv) > 2 else None
    )
    page = browser.new_page(viewport={"width": 1600, "height": 1050})
    page.goto(login.as_uri())
    with page.expect_popup() as tab:
        page.get_by_text("1. Sign in as owner").click()
    tab.value.wait_for_load_state()
    page.get_by_text("2. Open disk usage").click()
    page.wait_for_load_state()
    print("app", page.title(), flush=True)
    for _ in range(60):
        app = next((f for f in page.frames if f.locator(".new-thread").count()), None)
        if app:
            break
        page.wait_for_timeout(500)
    if not app:
        print("No agent pane", len(page.frames))
        sys.exit(1)
    initial = app.locator(".thread-tab.selected")
    old_title = initial.get_attribute("title") if initial.count() else None
    count = app.locator(".thread-tab").count()
    app.locator(".new-thread").click()
    app.locator(".thread-tab").nth(count).wait_for(state="attached")
    app.locator("#agent-auto").check()
    print("trial", sys.argv[1], initial.inner_text(), flush=True)
    for prompt in trials[sys.argv[1]]:
        box = app.locator("textarea.composer")
        button = app.locator(".chat-buttons .primary")
        box.fill(prompt)
        before = app.locator(".chat .tile.inline").count()
        start = time.monotonic()
        box.press("Control+Enter")
        first = None
        while button.is_disabled():
            if first is None and app.locator(".chat .tile.inline").count() > before:
                first = round(time.monotonic() - start, 2)
                print(
                    "preview",
                    first,
                    "seconds",
                    app.locator(".chat details.evalcard").count(),
                    "calls cumulative",
                    flush=True,
                )
            page.wait_for_timeout(200)
        print(
            "finished",
            round(time.monotonic() - start, 2),
            "tiles",
            app.locator(".chat .tile.inline").count(),
            "rows",
            app.locator(".chat .tile.inline tbody").evaluate_all(
                "(xs)=>xs.map(x=>x.rows.length)"
            ),
            "errors",
            app.locator(".chat .blockerr").count(),
            flush=True,
        )
    app.locator("#agent-auto").uncheck()
    live = app.locator(".chat .tile.inline tbody").evaluate_all(
        "(xs)=>xs.map(x=>x.rows.length)"
    )
    if old_title:
        for t in app.locator(".thread-tab").all():
            if t.get_attribute("title") == old_title:
                t.click()
                app.locator(".new-thread:enabled").wait_for()
                if live:
                    app.locator(".thread-tab").first.click()
                    app.locator(".new-thread:enabled").wait_for()
                    saved = app.locator(".chat .recorded-preview tbody").evaluate_all(
                        "(xs)=>xs.map(x=>x.rows.length)"
                    )
                    print("replayed rows", saved, flush=True)
                    assert saved == live
                    for back in app.locator(".thread-tab").all():
                        if back.get_attribute("title") == old_title:
                            back.click()
                            app.locator(".new-thread:enabled").wait_for()
                            break
                break
    browser.close()
