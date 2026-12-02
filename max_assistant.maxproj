{
	"name" : "max_assistant",
	"version" : 1,
	"creationdate" : 3842000000,
	"modificationdate" : 3842000000,
	"viewrect" : [ 100.0, 100.0, 400.0, 500.0 ],
	"autoorganize" : 0,
	"hideprojectwindow" : 0,
	"showdependencies" : 1,
	"autolocalize" : 0,
	"contents" : {
		"patchers" : {
			"assistant.maxpat" : {
				"kind" : "patcher",
				"local" : 1,
				"toplevel" : 1
			},
			"bridge.maxpat" : {
				"kind" : "patcher",
				"local" : 1
			}
		},
		"code" : {
			"assistant.js" : {
				"kind" : "javascript",
				"local" : 1
			},
			"bridge.js" : {
				"kind" : "javascript",
				"local" : 1
			}
		}
	},
	"layout" : {},
	"searchpath" : {
		"0" : { "bootpath" : "./javascript", "projectrelative" : 1, "label" : "javascript", "recursive" : 1, "enabled" : 1, "includeincollective" : 1 },
		"1" : { "bootpath" : "./code", "projectrelative" : 1, "label" : "code", "recursive" : 1, "enabled" : 1, "includeincollective" : 1 }
	},
	"detailsvisible" : 0,
	"amxdtype" : 0,
	"readonly" : 0,
	"devpathtype" : 0,
	"devpath" : ".",
	"sortmode" : 0,
	"viewmode" : 0,
	"includepackages" : 0
}
