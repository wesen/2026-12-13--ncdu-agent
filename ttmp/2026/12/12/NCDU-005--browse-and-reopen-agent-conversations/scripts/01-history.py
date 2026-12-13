"""Run from the repository root via tmux after private-app/run.sh login.

Use the NCDU-004 test thread for the non-destructive tab check. Restore the
starting selection. The optional --sample check sends invented text only and
does not create a Slop session. Do not print login URLs or history content.
"""

from pathlib import Path
from playwright.sync_api import Error, sync_playwright
import sys


def workbench(page):
    for _ in range(60):
        try:
            frame = next(
                (f for f in page.frames if f.locator(".history-open").count()), None
            )
            if frame:
                frame.locator(".history-open:enabled").wait_for()
                return frame
        except Error as exc:
            if "navigation" not in str(exc) and "detached" not in str(exc):
                raise
        page.wait_for_timeout(500)
    raise RuntimeError("No History button")


def open_history(frame):
    frame.locator(".history-open").click()
    frame.locator(".history-item").first.wait_for()
    frame.wait_for_function("""() => ![...document.querySelectorAll('.history-summary')]
      .some(n => /^(Reading conversation|Could not read)/.test(n.textContent))""")


def select(frame, index):
    frame.locator(".history-item").nth(index).click()
    frame.locator(".history-open:enabled").wait_for()
    frame.locator(".thread-history").wait_for(state="hidden")


def check_tabs(page):
    frame = workbench(page)
    open_history(frame)
    items = frame.locator(".history-item")
    count = items.count()
    print(
        "history entries", count, "visible tabs", frame.locator(".thread-tab").count()
    )
    current, test = frame.evaluate("""() => {
      const items=[...document.querySelectorAll('.history-item')];
      return [items.findIndex(v=>v.querySelector('.history-title span').textContent==='Current'),
        items.findIndex(v=>/^Thread 14 ·/.test(v.querySelector('small').textContent))];
    }""")
    assert current >= 0 and test >= 0
    print("initial, test positions", current, test)
    assert (
        "Reopen" not in items.nth(test).locator(".history-title span").inner_text()
    ), "This smoke check expects the existing NCDU-004 test tab to be open."
    assert "2 turns" in items.nth(test).locator("small").inner_text()
    assert items.nth(test).locator(".history-summary").inner_text().strip()
    assert items.nth(test).locator("strong").inner_text() != "Thread 14"
    assert frame.locator(".thread-history").evaluate(
        "(e)=>e.scrollWidth<=e.clientWidth"
    )
    before = frame.locator(".thread-tab").count()
    select(frame, test)
    saved = frame.locator(".recorded-preview tbody")
    assert saved.evaluate_all("(nodes)=>nodes.map(n=>n.rows.length)") == [10, 2]
    frame.locator(".thread-pair:has(.selected) .thread-close").click()
    frame.locator(".history-open:enabled").wait_for()
    assert frame.locator(".thread-tab").count() == before - 1

    def saved_count(frame):
        return frame.evaluate("""async () => {
          const snap = await window.NCDU.bridge.threadPreferences().get();
          return snap.data()?.closed?.length || 0;
        }""")

    assert saved_count(frame) == count - before + 1
    page.reload()
    frame = workbench(page)
    print(
        "tabs after reload",
        frame.locator(".thread-tab").count(),
        "closed",
        saved_count(frame),
    )
    assert frame.locator(".thread-tab").count() == before - 1
    open_history(frame)
    assert frame.locator(".history-item").count() == count
    frame.locator(".history-head input").check()
    frame.locator(".thread-history input[type=search]").fill("Thread 14")
    assert frame.locator(".history-item").count() == 1
    assert frame.locator(".history-title span").inner_text() == "Reopen"
    select(frame, 0)
    assert frame.locator(".thread-tab").count() == before
    assert frame.locator(".recorded-preview tbody").evaluate_all(
        "(nodes)=>nodes.map(n=>n.rows.length)"
    ) == [10, 2]
    open_history(frame)
    assert frame.locator(".history-item").count() == count
    select(frame, current)
    assert saved_count(frame) == count - before
    print(
        "close, reload, closed-only, search, reopen, 10+2 rows and return to original passed"
    )


def check_sample(frame):
    # Construct a detached second instance with a fixture as its only source
    # of turns. The constructor captures the two read methods and a null doc.
    # The real bridge is restored synchronously before any async calls.
    ok = frame.evaluate("""async () => {
      const N = window.NCDU, saved = N.bridge;
      const host = {composer:document.createElement('textarea'), send:{}, effort:{},restore(){}};
      let demo;
      try {
        N.bridge = {state:{disk:true},threadPreferences:()=>null,agent:{
          list:async()=>[{id:'fixture',key:'ncdu:disk:medium:fixture',title:'Thread 1'}],
          transcript:async()=>[{question:{text:'Which file type is largest in the imaginary demo?'},
              answer:{parts:[{kind:'text',text:'PNG files occupy 25 MB. The rest are small text files.'}]}}]
        }};
        demo=N.threads.create(host);
      } finally {N.bridge = saved;}
      await demo.init();
      const element=demo.element;
      const menu=element.querySelector('select');
      menu.value='summary';
      menu.dispatchEvent(new Event('change'));
      element.querySelector('.thread-edit .primary').click();
      while(menu.disabled) await new Promise(r=>setTimeout(r,100));
      const item = element.querySelector('.history-item');
      return !!item && item.querySelector('small').textContent.includes('AI summary')
        && /PNG/i.test(item.textContent) && !!item.querySelector('strong').textContent;
    }""")
    assert ok, "No usable model title and summary on fixture"
    print("synthetic model title, summary and AI label passed")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=sys.argv[1])
    page = browser.new_page(viewport={"width": 1600, "height": 1050})
    page.goto(Path("private-app/state/login.html").resolve().as_uri())
    with page.expect_popup() as tab:
        page.get_by_text("1. Sign in as owner").click()
    tab.value.wait_for_load_state()
    page.get_by_text("2. Open disk usage").click()
    page.wait_for_load_state()
    if "--sample-only" not in sys.argv:
        check_tabs(page)
    if "--sample" in sys.argv or "--sample-only" in sys.argv:
        check_sample(workbench(page))
    browser.close()
