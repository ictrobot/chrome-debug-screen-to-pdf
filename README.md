# Screen to PDF

A chrome extension that uses the [`Page.printToPDF` CDP method](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-printToPDF) via the [`chrome.debugger` interface](https://developer.chrome.com/docs/extensions/reference/api/debugger) to print the current tab as a PDF with screen formatting.

This can be useful on sites where print mode is basically broken, or as an alternative to screenshots with selectable and searchable text. These can be used for providing information to LLMs.

Can be loaded as an unpacked extension in developer mode.

Largely generated using codex.
