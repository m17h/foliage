#!/usr/bin/env bash
# usage: src/renderer/src/panels/agent/dev/shots.sh <outname> '<mock opts js object>' [extra shot args...]  (builds into the "agent" slot)
cd "C:/Users/owner/Documents/AI Projects/Agentic Game Engine"
out=$1; shift; opts=$1; shift
timeout 120 node scripts/shot.mjs --name agent --sample "$@" --eval "window.__mock=$opts;$(cat src/renderer/src/panels/agent/dev/mock.js)" 2>&1 | grep -v INEFFECTIVE | grep -v '^$' | tail -3
cp .shots/agent.png ".shots/$out.png" && echo "-> $out.png"
