"""Record the owner's sign-off of the plan in plan.json. make_briefs.py writes no brief before it.

  python sign_plan.py plan.json "<when, e.g. 2026-11-07 14:05>" "<who>"          the session's sign-off (signoff/<run>~plan)
  python sign_plan.py plan.json "<when>" "<who>" <slug>                          one chain's own sign-off (signoff/<run>~<slug>)

A decision may name its branch ("branch": "<slug>"): it is grilled in that chain's tab of the session page and signed off
with the chain. The session's sign-off covers the rest (the cross-cutting decisions) and the split into branches; a chain
with decisions of its own also needs its own sign-off before make_briefs.py writes its brief, and the other chains don't
wait for it. A plan with no per-branch decisions signs off once.

Only on an explicit sign-off: the session page's Sign Off button (its signoff doc in the page's database), the plan
page's, or the owner's own words. Refuses while a decision in its scope is undecided or a branch in it has no tasks:
planning means every question answered and every branch broken into tasks, each with the test that proves it. Refuses a
build branch with no size estimate (est_lines), or one over its cap (PR_MAX_LINES, or its own max_lines with a
max_lines_why): pr_size.py. A plan imported from an EGM design (egm_plan.py import) must also pass egm_plan.py check
before the session's sign-off: the approved design on the base, every design file owned, no file shared within a wave,
every journey delivered.
"""
import json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import egm_plan  # noqa: E402
import pr_size  # noqa: E402


def main(a):
    if len(a) < 3:
        print(__doc__); sys.exit(2)
    path, when, who = a[0], a[1], a[2]
    slug = a[3] if len(a) > 3 else ""
    plan = json.load(open(path, encoding="utf8"))
    branches = plan.get("branches", [])
    if slug and slug not in [b["slug"] for b in branches]:
        raise SystemExit(f"not signed off: no branch {slug} in {path}")
    mine = [d for d in plan.get("decisions", []) if (d.get("branch") or "") == slug]
    picked = [b for b in branches if b["slug"] == slug] if slug else branches
    problems = [f"decision {d.get('n')} ({d.get('title')}) is undecided" for d in mine if not d.get("decided")]
    problems += [f"branch {b['slug']} has no tasks" for b in picked if not b.get("tasks")]
    problems += [f"branch {b['slug']} task {t.get('id')} has no test that proves it"
                 for b in picked if b.get("mode", "build") == "build" for t in b.get("tasks", []) if not t.get("test")]
    sizing = pr_size.plan_problems(plan)
    problems += [p for p in sizing if p.startswith(f"branch {slug} ")] if slug else sizing
    if plan.get("design") and not slug:
        c = egm_plan.conf()
        problems += egm_plan.check(plan, c.get("REPO", "."), c.get("BASE", "develop"))
    problems = list(dict.fromkeys(problems))  # egm_plan.check sizes the branches too
    if problems:
        raise SystemExit("not signed off: " + "; ".join(problems))
    rec = {"at": when, "by": who, "decisions": [f"d{d['n']}" for d in mine]}
    if slug:
        plan.setdefault("signoffs", {})[slug] = rec
    else:
        plan["signed_off"] = dict(rec, branches=[b["slug"] for b in branches])
    json.dump(plan, open(path, "w", encoding="utf8"), indent=1, ensure_ascii=False)
    print(f"{path}: {slug or 'the session'} signed off {when} by {who}; next: make_briefs.py {path} " +
          (f"--slugs {slug}" if slug else "--wave 1"))


if __name__ == "__main__":
    main(sys.argv[1:])
