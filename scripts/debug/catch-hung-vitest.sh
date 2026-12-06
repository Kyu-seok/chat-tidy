#!/bin/zsh
# Runs vitest over and over. When a run outlives the limit, pauses the busiest
# worker with pause-worker.mjs, prints its stack, and stops.
# Usage: scripts/debug/catch-hung-vitest.sh [runs=15] [limit-seconds=50] [vitest args...]
# Tighten the loop by naming one file and shrinking its timeout, e.g.
#   scripts/debug/catch-hung-vitest.sh 10 30 src/panel/background-purge.test.tsx --testTimeout=2000
runs=${1:-15}; limit=${2:-50}; shift 2 2>/dev/null
here=${0:A:h}
kill_tree() { for child in $(pgrep -P $1); do kill_tree $child; done; kill $1 2>/dev/null; }
logs=$(mktemp -d)
cd "$here/../.."

for i in $(seq 1 $runs); do
  npx vitest run "$@" > "$logs/run-$i.log" 2>&1 &
  run=$!
  for _ in $(seq 1 $limit); do sleep 1; kill -0 $run 2>/dev/null || break; done
  if kill -0 $run 2>/dev/null; then
    worker=$(ps -axo pid=,%cpu=,command= | /usr/bin/grep 'vitest/dist/workers' | /usr/bin/grep -v grep | sort -k2 -nr | head -1 | awk '{print $1}')
    echo "run $i hung; pausing worker $worker (log: $logs/run-$i.log)"
    kill -USR1 $worker; sleep 1
    node "$here/pause-worker.mjs" 9229
    kill_tree $run
    exit 1
  fi
  wait $run; echo "run $i rc=$?"
done
echo "no hang in $runs runs (logs: $logs)"
