#!/usr/bin/env bash
# Closes the windows of loops that have ended. start.sh keeps its window at "Runner ended. Press Enter to close this
# window." (or "Loop ended. ...") so the last lines stay readable, and nothing closes it: a day of runs leaves dozens of
# idle mintty windows. A window is idle when the shell running a kit start.sh has no child left (runner.sh / qa-loop.sh
# has exited and it is waiting at that prompt). A loop still running always has its runner as that child, so it is
# never touched; neither is any other terminal.
#   close_idle.sh                      list the idle loop windows
#   close_idle.sh --apply              close them
#   close_idle.sh [--apply] --under D  only loops whose start.sh is under D (the selftest uses it)
# retire.sh runs it after retiring worktrees, so it runs with every merge-batch clean-up.
# Windows: minimised mintty windows (launch.sh). macOS / Linux: tmux sessions (launch.sh); screen sessions are listed
# by `screen -ls` and left alone.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/platform.sh"
APPLY=; UNDER=
while [ $# -gt 0 ]; do
    case "$1" in
        --apply) APPLY=1 ;;
        --under) [ $# -ge 2 ] || { echo "usage: close_idle.sh [--apply] [--under DIR]" >&2; exit 2; }
                 # as launch.sh writes the script's path (cd && pwd): a TMPDIR ending in / would leave a // that never matches
                 UNDER="$(cd "$2" 2>/dev/null && pwd || printf '%s' "${2%/}")/"; shift ;;
        *) echo "usage: close_idle.sh [--apply] [--under DIR]" >&2; exit 2 ;;
    esac
    shift
done

# Only a kit start.sh (the file exists and holds the prompt line), under --under when it was given.
kit_start() {
    [ -z "$UNDER" ] || [[ "$1" == "$UNDER"* ]] || return 1
    [ -f "$1" ] && grep -q "ended. Press Enter to close this window" "$1"
}

# A loop is idle when the shell running its start.sh has no child. A loop that is starting has none for a moment too
# (bash -l reading the profile, start.sh before it forks the runner), so scan prints the candidates and only one idle in
# two scans 3 s apart (same process, same answer) counts.
if [ "$PLATFORM" = windows ]; then
    # Prints "msys-pid winpid kind": each mintty whose shell has no child, and each orphaned shell.
    scan() {
        # Cygwin ps: [flag] PID PPID PGID WINPID TTY UID STIME COMMAND, STIME one or two words. COMMAND is the exe only.
        local rows pid ppid winpid cmd shell
        rows=$(ps -l | awk 'NR > 1 { if ($1 !~ /^[0-9]+$/) $1 = ""; $0 = $0; print $1, $2, $4, $NF }')
        has_child() { awk -v p="$1" '$2 == p { found = 1 } END { exit !found }' <<<"$rows"; }
        exists() { awk -v p="$1" '$1 == p { found = 1 } END { exit !found }' <<<"$rows"; }
        while read -r pid ppid winpid cmd; do
            if [ "$cmd" = /usr/bin/mintty ]; then
                shell=$(awk -v p="$pid" '$2 == p { print $1; exit }' <<<"$rows")
                [ -n "$shell" ] && ! has_child "$shell" && echo "$pid $winpid window"
            elif [ "$cmd" = /usr/bin/bash ] && ! exists "$ppid" && ! has_child "$pid"; then
                # A window closed by hand or by a crash can leave its shell behind, parentless and waiting on a dead
                # pty forever. Only a shell running a kit start.sh stays a candidate (checked below). If MSYS has
                # already reused the dead parent's pid, the orphan looks parented and is missed until that pid frees.
                echo "$pid $winpid orphan"
            fi
        done <<<"$rows"
    }
else
    # Prints "pane-id session start.sh-pid script": each tmux pane whose kit start.sh shell has no child. Only that pane
    # is closed (its session goes with it when it was the last), never a pane the owner opened beside it.
    # Whether the start.sh shell has a child that is its runner. A newer macOS caffeinate runs the bash in its own
    # process and keeps a caffeinate child beside it while it holds the Mac awake: that child is not the runner.
    runner_of() {
        local k
        for k in $(pgrep -P "$1"); do
            case "$(ps -o comm= -p "$k")" in *caffeinate) ;; *) return 0 ;; esac
        done
        return 1
    }
    scan() {
        command -v tmux >/dev/null 2>&1 || return 0
        local pane name panepid p sp script
        while read -r pane name panepid; do
            # launch.sh starts `env PATH=.. [caffeinate -is] bash start.sh`: the pane's process (env execs) is
            # caffeinate on macOS, whose child is the bash (or, on a newer macOS, the bash itself, with caffeinate as
            # its child). Match the process that IS `bash .../start.sh`.
            sp=
            for p in "$panepid" $(pgrep -P "$panepid"); do
                script=$(ps -o args= -p "$p" | sed -nE 's#^([^ ]*/)?bash ([^ ]*/start\.sh).*#\2#p')
                [ -n "$script" ] && { sp=$p; break; }
            done
            [ -n "$sp" ] && ! runner_of "$sp" && echo "$pane $name $sp $script"
        done < <(tmux list-panes -a -F '#{pane_id} #{session_name} #{pane_pid}' 2>/dev/null)
    }
fi
first=$(scan | sort)
[ -z "$first" ] || { sleep 3; first=$(comm -12 <(echo "$first") <(scan | sort)); }
[ -n "$first" ] || { echo "no idle loop windows"; exit 0; }
idle=(); while IFS= read -r l; do idle+=("$l"); done <<<"$first"   # not mapfile: macOS ships bash 3.2

n=0
if [ "$PLATFORM" = windows ]; then
    # The command line (title and script) comes from Windows: Cygwin ps doesn't show arguments. ids are ps's numbers.
    ids=$(printf '%s\n' "${idle[@]}" | awk '{ print $2 }' | paste -sd, -)
    [[ "$ids" =~ ^[0-9,]+$ ]] || { echo "unexpected ps output: $ids" >&2; exit 1; }
    lines=$(powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='mintty.exe' or Name='bash.exe'\" | Where-Object { @($ids) -contains \$_.ProcessId } | ForEach-Object { \"\$(\$_.ProcessId)\`t\$(\$_.CommandLine)\" }" | tr -d '\r')
    # Every candidate was alive a moment ago, so an empty answer is PowerShell failing, not "nothing idle".
    [ -n "$lines" ] || { echo "PowerShell returned no command lines for ${#idle[@]} candidate(s); nothing closed" >&2; exit 1; }
    for entry in "${idle[@]}"; do
        read -r pid winpid kind <<<"$entry"
        cl=$(awk -F'\t' -v w="$winpid" '$1 == w { print $2; exit }' <<<"$lines")
        script=$(sed -nE 's#.*bash(\.exe"?)? -l ([^ ]*/start\.sh).*#\2#p' <<<"$cl")
        [ -n "$script" ] && kit_start "$script" || continue
        if [ "$kind" = window ]; then   # Windows quotes the title only when it holds a space
            title=$(sed -nE 's#.* -t ("([^"]*)"|([^ ]*)) .*#\2\3#p' <<<"$cl")
        else
            args=$(sed -nE 's#.* -l ([^ ]*/start\.sh.*)#\1#p' <<<"$cl")
            title="${args:-$script}  (window already gone)"
        fi
        n=$((n + 1))
        if [ -z "$APPLY" ]; then
            echo "idle    ${title:-$script}"
        elif kill "$pid" 2>/dev/null; then   # by its MSYS pid only: a Windows pid can be reused once the process exits
            echo "closed  ${title:-$script}"
        else
            echo "gone    ${title:-$script}  (it exited first)"
        fi
    done
else
    for entry in "${idle[@]}"; do
        read -r pane name sp script <<<"$entry"
        kit_start "$script" || continue
        n=$((n + 1))
        if [ -n "$APPLY" ]; then tmux kill-pane -t "$pane" && echo "closed  $name"; else echo "idle    $name"; fi
    done
fi
[ "$n" -gt 0 ] || echo "no idle loop windows"
[ -n "$APPLY" ] || [ "$n" -eq 0 ] || echo "close them: $0 --apply${UNDER:+ --under $UNDER}"
