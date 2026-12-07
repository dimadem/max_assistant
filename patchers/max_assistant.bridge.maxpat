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
			20.0,
			120.0,
			1500.0,
			380.0
		],
		"autosave": 0,
		"boxes": [
			{
				"box": {
					"comment": "command <json>, pin, unpin, report, reset",
					"id": "obj-in",
					"index": 0,
					"maxclass": "inlet",
					"numinlets": 0,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						30.0,
						30.0,
						30.0,
						30.0
					]
				}
			},
			{
				"box": {
					"id": "obj-console",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 3,
					"outlettype": [
						"",
						"",
						"int"
					],
					"patching_rect": [
						150.0,
						30.0,
						300.0,
						22.0
					],
					"text": "console"
				}
			},
			{
				"box": {
					"id": "obj-source",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 5,
					"outlettype": [
						"",
						"",
						"",
						"",
						""
					],
					"patching_rect": [
						150.0,
						110.0,
						150.0,
						22.0
					],
					"text": "route v8 bang set triggers"
				}
			},
			{
				"box": {
					"id": "obj-words",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 3,
					"outlettype": [
						"",
						"",
						""
					],
					"patching_rect": [
						300.0,
						70.0,
						125.0,
						22.0
					],
					"text": "route bang separator"
				}
			},
			{
				"box": {
					"id": "obj-text",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						365.0,
						110.0,
						60.0,
						22.0
					],
					"text": "tosymbol"
				}
			},
			{
				"box": {
					"id": "obj-line",
					"maxclass": "newobj",
					"numinlets": 3,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						150.0,
						160.0,
						300.0,
						22.0
					],
					"text": "join 3 @triggers 1"
				}
			},
			{
				"box": {
					"id": "obj-console-line",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						150.0,
						210.0,
						125.0,
						22.0
					],
					"text": "prepend console_line"
				}
			},
			{
				"box": {
					"id": "obj-errors",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 3,
					"outlettype": [
						"",
						"",
						"int"
					],
					"patching_rect": [
						500.0,
						30.0,
						150.0,
						22.0
					],
					"text": "console @showonlyerrors 1"
				}
			},
			{
				"box": {
					"id": "obj-error-source",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 5,
					"outlettype": [
						"",
						"",
						"",
						"",
						""
					],
					"patching_rect": [
						500.0,
						110.0,
						150.0,
						22.0
					],
					"text": "route v8 bang set triggers"
				}
			},
			{
				"box": {
					"id": "obj-error",
					"maxclass": "newobj",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						500.0,
						160.0,
						150.0,
						22.0
					],
					"text": "join 2 @triggers 1"
				}
			},
			{
				"box": {
					"id": "obj-console-error-type",
					"maxclass": "message",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						500.0,
						210.0,
						135.0,
						22.0
					],
					"text": "console_error_type $1"
				}
			},
			{
				"box": {
					"id": "obj-adoutput",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 2,
					"outlettype": [
						"signal",
						"signal"
					],
					"patching_rect": [
						700.0,
						30.0,
						280.0,
						22.0
					],
					"text": "adoutput~"
				}
			},
			{
				"box": {
					"id": "obj-peak-1",
					"maxclass": "newobj",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						"float"
					],
					"patching_rect": [
						700.0,
						110.0,
						60.0,
						22.0
					],
					"text": "peakamp~"
				}
			},
			{
				"box": {
					"id": "obj-average-1",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						"signal"
					],
					"patching_rect": [
						835.0,
						110.0,
						125.0,
						22.0
					],
					"text": "average~ 480000 rms"
				}
			},
			{
				"box": {
					"id": "obj-snapshot-1",
					"maxclass": "newobj",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						"float"
					],
					"patching_rect": [
						835.0,
						160.0,
						62.0,
						22.0
					],
					"text": "snapshot~"
				}
			},
			{
				"box": {
					"id": "obj-audio-peak-1",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						700.0,
						210.0,
						125.0,
						22.0
					],
					"text": "prepend audio_peak 1"
				}
			},
			{
				"box": {
					"id": "obj-audio-rms-1",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						835.0,
						210.0,
						125.0,
						22.0
					],
					"text": "prepend audio_rms 1"
				}
			},
			{
				"box": {
					"id": "obj-peak-2",
					"maxclass": "newobj",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						"float"
					],
					"patching_rect": [
						970.0,
						110.0,
						60.0,
						22.0
					],
					"text": "peakamp~"
				}
			},
			{
				"box": {
					"id": "obj-average-2",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						"signal"
					],
					"patching_rect": [
						1105.0,
						110.0,
						125.0,
						22.0
					],
					"text": "average~ 480000 rms"
				}
			},
			{
				"box": {
					"id": "obj-snapshot-2",
					"maxclass": "newobj",
					"numinlets": 2,
					"numoutlets": 1,
					"outlettype": [
						"float"
					],
					"patching_rect": [
						1105.0,
						160.0,
						62.0,
						22.0
					],
					"text": "snapshot~"
				}
			},
			{
				"box": {
					"id": "obj-audio-peak-2",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						970.0,
						210.0,
						125.0,
						22.0
					],
					"text": "prepend audio_peak 2"
				}
			},
			{
				"box": {
					"id": "obj-audio-rms-2",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						1105.0,
						210.0,
						125.0,
						22.0
					],
					"text": "prepend audio_rms 2"
				}
			},
			{
				"box": {
					"id": "obj-dspstate",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 4,
					"outlettype": [
						"int",
						"float",
						"int",
						"int"
					],
					"patching_rect": [
						1240.0,
						30.0,
						125.0,
						22.0
					],
					"text": "dspstate~"
				}
			},
			{
				"box": {
					"id": "obj-audio-dsp",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						1240.0,
						210.0,
						105.0,
						22.0
					],
					"text": "prepend audio_dsp"
				}
			},
			{
				"box": {
					"id": "obj-audio-sr",
					"maxclass": "newobj",
					"numinlets": 1,
					"numoutlets": 1,
					"outlettype": [
						""
					],
					"patching_rect": [
						1355.0,
						210.0,
						100.0,
						22.0
					],
					"text": "prepend audio_sr"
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
						270.0,
						190.0,
						22.0
					],
					"saved_object_attributes": {
						"parameter_enable": 0
					},
					"text": "v8 max_assistant.bridge.js #1 #2",
					"textfile": {
						"filename": "max_assistant.bridge.js",
						"flags": 0,
						"embed": 0,
						"autowatch": 1
					}
				}
			},
			{
				"box": {
					"comment": "bridgeResult <json>, target <json>",
					"id": "obj-out",
					"index": 0,
					"maxclass": "outlet",
					"numinlets": 1,
					"numoutlets": 0,
					"patching_rect": [
						30.0,
						320.0,
						30.0,
						30.0
					]
				}
			}
		],
		"lines": [
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-in",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-line",
						0
					],
					"source": [
						"obj-console",
						2
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-line",
						2
					],
					"source": [
						"obj-console",
						2
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-words",
						0
					],
					"source": [
						"obj-console",
						1
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-text",
						0
					],
					"source": [
						"obj-words",
						2
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-line",
						2
					],
					"source": [
						"obj-text",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-source",
						0
					],
					"source": [
						"obj-console",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-line",
						1
					],
					"source": [
						"obj-source",
						4
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-console-line",
						0
					],
					"source": [
						"obj-line",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-console-line",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-error",
						0
					],
					"source": [
						"obj-errors",
						2
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-error-source",
						0
					],
					"source": [
						"obj-errors",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-error",
						1
					],
					"source": [
						"obj-error-source",
						4
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-console-error-type",
						0
					],
					"source": [
						"obj-error",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-console-error-type",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-peak-1",
						0
					],
					"source": [
						"obj-adoutput",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-average-1",
						0
					],
					"source": [
						"obj-adoutput",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-snapshot-1",
						0
					],
					"source": [
						"obj-average-1",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-peak-1",
						0
					],
					"source": [
						"obj-peak-1",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-rms-1",
						0
					],
					"source": [
						"obj-snapshot-1",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-peak-1",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-rms-1",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-peak-2",
						0
					],
					"source": [
						"obj-adoutput",
						1
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-average-2",
						0
					],
					"source": [
						"obj-adoutput",
						1
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-snapshot-2",
						0
					],
					"source": [
						"obj-average-2",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-peak-2",
						0
					],
					"source": [
						"obj-peak-2",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-rms-2",
						0
					],
					"source": [
						"obj-snapshot-2",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-peak-2",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-rms-2",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-dsp",
						0
					],
					"source": [
						"obj-dspstate",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-audio-sr",
						0
					],
					"source": [
						"obj-dspstate",
						1
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-dsp",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-v8",
						0
					],
					"source": [
						"obj-audio-sr",
						0
					]
				}
			},
			{
				"patchline": {
					"destination": [
						"obj-out",
						0
					],
					"source": [
						"obj-v8",
						0
					]
				}
			}
		]
	}
}
