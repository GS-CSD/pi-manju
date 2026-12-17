# Production governance dependency notice

This notice covers dependencies added for production-stage content fingerprints and the local SQLite project library. It is not a complete inventory of the repository's existing dependencies. Include the applicable license notices when distributing bundled software.

## @noble/hashes 1.8.0

Source: https://github.com/paulmillr/noble-hashes

The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Local SQLite project library

`@libsql/client` 0.15.15 declares the MIT license (https://github.com/tursodatabase/libsql-client-ts). It is used through the local `sqlite3` entrypoint; no hosted Turso service is configured. Distribution must retain the applicable upstream client notices and include the matching native platform dependency.

`libsql` 0.5.29 includes this license:

The MIT License (MIT)

Copyright (c) 2017 Joshua Wise
Copyright (c) 2023 Pekka Enberg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## External Pi Agent SDK

Video Studio optionally loads the user's installed `@earendil-works/pi-coding-agent` SDK through a separate Node worker; tested version: 0.86.1, declared license: MIT. Pi and its transitive dependencies are not copied or bundled by these adapter changes. Any future bundled distribution must retain the applicable upstream notices and review dependency/platform compatibility. See `VIDEO_STUDIO_PI_AGENT.zh-CN.md`.

## OpenMontage

OpenMontage was reviewed as an architecture reference, not bundled or used as a runtime dependency. It is licensed AGPLv3; see `OPENMONTAGE_INTEGRATION.zh-CN.md` for the reference version and scope.
