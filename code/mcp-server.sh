#!/bin/sh
# Starts the MCP server beside this file, `sh mcp-server.sh`, under the `node` on
# PATH, or without one of 22.13 or later under the Node inside Max.
# stdin and stdout are the server's: nothing here may read or write them.

max_node="/Applications/Max.app/Contents/Resources/C74/packages/Node for Max/source/bin/osx/node/node"
is_recent='var v = process.versions.node.split("."); process.exit(v[0] > 22 || (v[0] == 22 && v[1] >= 13) ? 0 : 1)'

for node in node "$max_node"; do
	if "$node" -e "$is_recent" </dev/null >/dev/null 2>&1; then
		exec "$node" "$(dirname "$0")/mcp-server.js" "$@"
	fi
done

echo "Max Assistant needs Node.js 22.13 or later. There is none on PATH, and none in Max ($max_node). Install Max 9.2 or later in /Applications, or Node.js from https://nodejs.org." >&2
exit 1
