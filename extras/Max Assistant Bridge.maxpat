{
	"patcher": {
		"fileversion": 1,
		"appversion": {
			"major": 9,
			"minor": 2,
			"revision": 1,
			"architecture": "x64",
			"modernui": 1
		},
		"classnamespace": "box",
		"rect": [
			120.0,
			120.0,
			460.0,
			180.0
		],
		"autosave": 0,
		"boxes": [
			{
				"box": {
					"id": "obj-1",
					"maxclass": "comment",
					"numinlets": 1,
					"numoutlets": 0,
					"patching_rect": [
						30.0,
						25.0,
						400.0,
						33.0
					],
					"linecount": 2,
					"text": "MCP bridge for Claude (Max 9.2+). Keep this window open; click the patch you want edited, then ask Claude."
				}
			},
			{
				"box": {
					"id": "obj-bridge",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						30.0,
						80.0,
						215.0,
						22.0
					],
					"text": "max_assistant.bridge http standalone",
					"varname": "bridge"
				}
			}
		],
		"lines": []
	}
}
