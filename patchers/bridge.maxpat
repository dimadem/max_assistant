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
					"text": "MCP bridge on [v8] alone (Max 9.2+). Keep this window open; click your patch, then ask Claude."
				}
			},
			{
				"box": {
					"id": "obj-v8",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						30.0,
						80.0,
						120.0,
						22.0
					],
					"saved_object_attributes": {
						"parameter_enable": 0
					},
					"text": "v8 bridge.js http",
					"textfile": {
						"filename": "bridge.js",
						"flags": 0,
						"embed": 0,
						"autowatch": 1
					},
					"varname": "v8"
				}
			}
		],
		"lines": []
	}
}
