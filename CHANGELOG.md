# Changelog

## [25.6.19](https://github.com/ax-llm/ax/compare/25.6.18...25.6.19) (2027-01-01)

### Performance Improvements

* **go:** reuse compiled Goja startup scripts and install protected bindings once per session ([#1094](https://github.com/ax-llm/ax/pull/1094))
* **python:** compile the QuickJS WebAssembly module once during concurrent startup and batch initial bindings ([#1094](https://github.com/ax-llm/ax/pull/1094))

## [25.6.18](https://github.com/ax-llm/ax/compare/25.6.17...25.6.18) (2026-12-31)

### Bug Fixes

* **stream:** decode ArrayBuffers from other realms ([#1088](https://github.com/ax-llm/ax/issues/1088)) ([de0a19d](https://github.com/ax-llm/ax/commit/de0a19d9880d6b7d7e10066dfaa3c03992ea7722))
* **util:** retain partial JSON values across Unicode escape boundaries ([#1089](https://github.com/ax-llm/ax/issues/1089)) ([05281d0](https://github.com/ax-llm/ax/commit/05281d078f6d284ad48577b3c34122b2fbfc1104))

## [25.6.17](https://github.com/ax-llm/ax/compare/25.6.16...25.6.17) (2026-12-30)

### Features

* add the ax-improve workflow and beginner guide ([#1069](https://github.com/ax-llm/ax/issues/1069)) ([16dca99](https://github.com/ax-llm/ax/commit/16dca99cf6aea40ac054aefbe7ba725fb29fbb12))
* **axir:** port Gemini Live 1 and Live Duplex 1 to generated SDKs ([#1067](https://github.com/ax-llm/ax/issues/1067)) ([24d3c29](https://github.com/ax-llm/ax/commit/24d3c29c23452d5e906dc2268298a91f3bf7ea5a))

## [25.6.16](https://github.com/ax-llm/ax/compare/25.6.15...25.6.16) (2026-12-26)

### Features

* **axir:** support Unicode property escapes in generated validators ([#1064](https://github.com/ax-llm/ax/issues/1064)) ([aea1bdd](https://github.com/ax-llm/ax/commit/aea1bddbf2d253a2933f686ec975cabae4a6446c))
* **bedrock:** add EU inference profiles for Claude Sonnet 5.5 and Haiku 5.5 ([#1063](https://github.com/ax-llm/ax/issues/1063)) ([2cd2641](https://github.com/ax-llm/ax/commit/2cd2641be3ad4cb7196d9e0106a7ce84a31c9e0e))

### Bug Fixes

* **bedrock:** send non-object JSON tool results as text ([#1062](https://github.com/ax-llm/ax/issues/1062)) ([ef6fe3d](https://github.com/ax-llm/ax/commit/ef6fe3d25034c24a07269ed07c35a3e093933280))
* **dsp,ucp:** support Unicode property escapes in schema patterns ([#1061](https://github.com/ax-llm/ax/issues/1061)) ([9ba3f69](https://github.com/ax-llm/ax/commit/9ba3f6956bbaf69998729690feafc63e599bfceb))
* **openai:** surface model shutdown dates and migrate the fast preset ([#1065](https://github.com/ax-llm/ax/issues/1065)) ([d5fe8f6](https://github.com/ax-llm/ax/commit/d5fe8f6842e42804f9733850737ccb059849a4ee))

## [25.6.15](https://github.com/ax-llm/ax/compare/25.6.14...25.6.15) (2026-12-19)

### Features

* **ai:** add Gemini Live 1 and Duplex 1 realtime sessions ([#1057](https://github.com/ax-llm/ax/issues/1057)) ([b2eccc0](https://github.com/ax-llm/ax/commit/b2eccc0d0fe5f53d3e9efca3712f3a58b7bca563))
* **ai:** refresh provider models and deployment profiles ([#1058](https://github.com/ax-llm/ax/issues/1058)) ([103164c](https://github.com/ax-llm/ax/commit/103164cd92b1898037230cc46f7976faca0913a6))

## [25.6.14](https://github.com/ax-llm/ax/compare/25.6.13...25.6.14) (2026-12-16)

### Features

* Add Gemini 4 Neon and Carbon in TypeScript, Python, Java, C++, Go, and Rust. Keep Argon as a deprecated model ID for existing integrations. Update the model catalog, docs, and runnable examples. ([#1052](https://github.com/ax-llm/ax/pull/1052))

## [25.6.13](https://github.com/ax-llm/ax/compare/25.6.12...25.6.13) (2026-12-16)

### Bug Fixes

* **train:** isolate held-out cases, pair accepted replies and drain graders ([#1049](https://github.com/ax-llm/ax/issues/1049)) ([a01ba66](https://github.com/ax-llm/ax/commit/a01ba66702dc92f160a0a4bec13c4b364c99cb27))

## [25.6.12](https://github.com/ax-llm/ax/compare/25.6.11...25.6.12) (2026-12-16)

### Features

* **train:** unify environment rewards, isolate candidates and drain step hosts ([#1047](https://github.com/ax-llm/ax/issues/1047)) ([6c15691](https://github.com/ax-llm/ax/commit/6c156914f88474482417265215cabf61304ada29))

## [25.6.11](https://github.com/ax-llm/ax/compare/25.6.10...25.6.11) (2026-12-16)

## [25.6.10](https://github.com/ax-llm/ax/compare/25.6.9...25.6.10) (2026-12-15)

### Features

* **baseten:** add DeepSeek V4.1 Flash 1214 to the baseten profile ([#1039](https://github.com/ax-llm/ax/issues/1039)) ([72b552d](https://github.com/ax-llm/ax/commit/72b552d0cf793f243f363d574cdbd6a5910b931e))
* **flow:** evaluate execution plans and show agent benchmarks ([#1034](https://github.com/ax-llm/ax/issues/1034)) ([b3b9298](https://github.com/ax-llm/ax/commit/b3b9298e30cf7c91ba301333d2083484475281b6))

## [25.6.9](https://github.com/ax-llm/ax/compare/25.6.8...25.6.9) (2026-12-15)

### Features

* **agent:** preload context with a single optional decision service across runtimes ([#1032](https://github.com/ax-llm/ax/issues/1032)) ([143d9c1](https://github.com/ax-llm/ax/commit/143d9c181faf5d12acdf4f5de51abdfd48c81629))
* **ai:** make the baseten profile work out of the box, and send images from tool results ([#1028](https://github.com/ax-llm/ax/issues/1028)) ([bac8635](https://github.com/ax-llm/ax/commit/bac86351f20a7c06e7c7675fe8e3d0d85885dddd))
* **axflow:** validate contracts, fix guarded routing and evaluate alternative models ([#1025](https://github.com/ax-llm/ax/issues/1025)) ([87fac59](https://github.com/ax-llm/ax/commit/87fac59d0d0a5a17af80014dec5493124dc08c43))
* **train:** share verified environments across evaluation, GEPA, SFT and GRPO ([#1023](https://github.com/ax-llm/ax/issues/1023)) ([0e90599](https://github.com/ax-llm/ax/commit/0e90599b60a687ecfdb95e6667a21c4bcb1e818f))
* **website:** introduce Ax through an interactive quick start and illustrated product guides ([#1017](https://github.com/ax-llm/ax/issues/1017)) ([8960641](https://github.com/ax-llm/ax/commit/896064169b99b45d412f4778c451659d5b0ad943))

### Bug Fixes

* **agent:** preserve interrupted work and align recovery across all five backends ([#1031](https://github.com/ax-llm/ax/issues/1031)) ([5f8213c](https://github.com/ax-llm/ax/commit/5f8213c15b2da5e0833b169bd3369ee43212fd91))
* **ai,gen:** type OpenAI in-stream errors and keep a dead stream's output out of its retry ([#1026](https://github.com/ax-llm/ax/issues/1026)) ([e5213da](https://github.com/ax-llm/ax/commit/e5213da12d23035844ead32644eee4a82e65a9e0))
* **ai:** support Vertex API keys and migrate OpenAI audio defaults ([#1029](https://github.com/ax-llm/ax/issues/1029)) ([043c112](https://github.com/ax-llm/ax/commit/043c112ac96f18ec75905a3cfa9d418e435b4163)), closes [#1024](https://github.com/ax-llm/ax/issues/1024) [#1027](https://github.com/ax-llm/ax/issues/1027)
* **axflow:** fix scheduling and cache isolation, and port decision routing to AxIR ([#1015](https://github.com/ax-llm/ax/issues/1015)) ([b005dfe](https://github.com/ax-llm/ax/commit/b005dfe1895cbe3956c5e6b0d1ea905db39f6ba8))
* **mcp:** validate SSE retry delays ([#1016](https://github.com/ax-llm/ax/issues/1016)) ([3917946](https://github.com/ax-llm/ax/commit/39179461b204dc3f5f35cb3f0d8cd573990bb3b9))

## [25.6.8](https://github.com/ax-llm/ax/compare/25.6.7...25.6.8) (2026-12-13)

### Features

* **bedrock:** support GPT-6.3 Astra on Converse ([#1012](https://github.com/ax-llm/ax/issues/1012)) ([e5ebcc2](https://github.com/ax-llm/ax/commit/e5ebcc28ba1f2ccf3d0e6d7349e901bd66954747)), closes [#1011](https://github.com/ax-llm/ax/issues/1011)

## [25.6.7](https://github.com/ax-llm/ax/compare/25.6.6...25.6.7) (2026-12-13)

### Bug Fixes

* **funcs:** reject failed Docker container list and logs requests ([#1006](https://github.com/ax-llm/ax/issues/1006)) ([7642dc5](https://github.com/ax-llm/ax/commit/7642dc52d92094b920efe09128ebf0281026739f))
* **mcp:** handle the WebSocket listening rejection when nobody listens ([#1008](https://github.com/ax-llm/ax/issues/1008)) ([339fda3](https://github.com/ax-llm/ax/commit/339fda3bcee596621cfc8bad9932f67dcafff7f8)), closes [#1005](https://github.com/ax-llm/ax/issues/1005)
* **mcp:** reject legacy SSE connect when the stream ends before the endpoint event ([#1007](https://github.com/ax-llm/ax/issues/1007)) ([e40d5b6](https://github.com/ax-llm/ax/commit/e40d5b6dd332f60e446b53cbbf7a45f9edf73e79)), closes [#1001](https://github.com/ax-llm/ax/issues/1001)

## [25.6.6](https://github.com/ax-llm/ax/compare/25.6.5...25.6.6) (2026-12-12)

### Bug Fixes

* **agent:** a discover that loads skill guides says which ones ([#1003](https://github.com/ax-llm/ax/issues/1003)) ([7dc1a9a](https://github.com/ax-llm/ax/commit/7dc1a9aecb304a4a17e28b4d9da9088a06da9a51))

## [25.6.5](https://github.com/ax-llm/ax/compare/25.6.4...25.6.5) (2026-12-11)

### Bug Fixes

* **azure-openai:** move the default model to gpt-5.4-mini ([#999](https://github.com/ax-llm/ax/issues/999)) ([5045dbd](https://github.com/ax-llm/ax/commit/5045dbd5f6d72697a1460f60a392c4642686692b))

## [25.6.4](https://github.com/ax-llm/ax/compare/25.6.3...25.6.4) (2026-12-11)

### Bug Fixes

* **openai:** move retired gpt-5 defaults to gpt-5.4 ([#995](https://github.com/ax-llm/ax/issues/995)) ([34d9911](https://github.com/ax-llm/ax/commit/34d9911e937e23abbc57548e67d3ae51b2e704ba))

## [25.6.3](https://github.com/ax-llm/ax/compare/25.6.2...25.6.3) (2026-12-11)

### Features

* **skills:** add a train skill to the generated packages ([#993](https://github.com/ax-llm/ax/issues/993)) ([bc73a79](https://github.com/ax-llm/ax/commit/bc73a7993f4754673168c30a6f4ed5247a520cb7))

### Bug Fixes

* **funcs:** strip Docker stream frame headers from command output and logs ([#991](https://github.com/ax-llm/ax/issues/991)) ([85adf59](https://github.com/ax-llm/ax/commit/85adf5931c3e099b067351010dc8e9999e674b32))

## [25.6.2](https://github.com/ax-llm/ax/compare/25.6.1...25.6.2) (2026-12-11)

### Bug Fixes

* **apicall:** stop waiting for a retry when the caller aborts ([#987](https://github.com/ax-llm/ax/issues/987)) ([37f76d5](https://github.com/ax-llm/ax/commit/37f76d5b5aea608f3e1d786307b0947866f85a3a))

## [25.6.1](https://github.com/ax-llm/ax/compare/25.6.0...25.6.1) (2026-12-11)

### Bug Fixes

* **train:** write verl dataset rows without importing verl ([#985](https://github.com/ax-llm/ax/issues/985)) ([2cb431b](https://github.com/ax-llm/ax/commit/2cb431b738854760ade438675493277d3ddd09c6))

## [25.6.0](https://github.com/ax-llm/ax/compare/25.5.0...25.6.0) (2026-12-11)

### Features

* **gen,train:** chat log entries name their output contract; code_reply and pass_rate_interval ([#983](https://github.com/ax-llm/ax/issues/983)) ([28ee2fc](https://github.com/ax-llm/ax/commit/28ee2fcf60297fa0de084fc8f8642843db52ab53))

### Bug Fixes

* **ax:** export the summarizer-turn helpers from the package index ([#982](https://github.com/ax-llm/ax/issues/982)) ([7542bc6](https://github.com/ax-llm/ax/commit/7542bc628b1683aa9c9127781485fbe4dfe9c734))

## [25.5.0](https://github.com/ax-llm/ax/compare/25.4.21...25.5.0) (2026-12-10)

### Features

* **agent:** opt-in append prompt layout for training ([#973](https://github.com/ax-llm/ax/issues/973)) ([#980](https://github.com/ax-llm/ax/issues/980)) ([36cd28d](https://github.com/ax-llm/ax/commit/36cd28d18a6d31881a456ca1e761332231cef372)), closes [#975](https://github.com/ax-llm/ax/issues/975)
* train the model behind an agent on its own runs ([#973](https://github.com/ax-llm/ax/issues/973)) ([#974](https://github.com/ax-llm/ax/issues/974)) ([b17c4c1](https://github.com/ax-llm/ax/commit/b17c4c11a0cfbfe2f1b76d5a4db3d6155d79ef8e))
* **train:** ax-step/1 step servers for Java, C++ and Rust ([#973](https://github.com/ax-llm/ax/issues/973)) ([#979](https://github.com/ax-llm/ax/issues/979)) ([acf4cff](https://github.com/ax-llm/ax/commit/acf4cffc816e0cdbfb531f131b0319e7584b1dc5)), closes [#974](https://github.com/ax-llm/ax/issues/974)
* **train:** train and serve a program's model with the Tinker SDK directly ([#973](https://github.com/ax-llm/ax/issues/973)) ([#976](https://github.com/ax-llm/ax/issues/976)) ([50b8cb0](https://github.com/ax-llm/ax/commit/50b8cb0c54784bc5d90b0b8b7b497f5ecf739be9))
* **train:** turn records and stage training for AxGen and AxFlow ([#973](https://github.com/ax-llm/ax/issues/973)) ([#975](https://github.com/ax-llm/ax/issues/975)) ([930aa9f](https://github.com/ax-llm/ax/commit/930aa9f338abdd5e7dc7da62207b0ecbf1fb2300)), closes [#974](https://github.com/ax-llm/ax/issues/974) [#976](https://github.com/ax-llm/ax/issues/976)

### Bug Fixes

* **gen:** report a cut-off reply that does not parse as cut off ([#978](https://github.com/ax-llm/ax/issues/978)) ([74c3e00](https://github.com/ax-llm/ax/commit/74c3e00e35994d581cc280aa019ec6ea5133bb36))

## [25.4.21](https://github.com/ax-llm/ax/compare/25.4.20...25.4.21) (2026-12-08)

### Bug Fixes

* **mcp:** cancel retried Streamable HTTP response bodies without blocking retries ([#971](https://github.com/ax-llm/ax/issues/971)) ([af0b4fc](https://github.com/ax-llm/ax/commit/af0b4fcf5b31114be549acc40dbfb9eee006271e)), closes [#966](https://github.com/ax-llm/ax/issues/966)

## [25.4.20](https://github.com/ax-llm/ax/compare/25.4.19...25.4.20) (2026-12-08)

### Bug Fixes

* **agent:** end the actor program at the first final() in every port ([#967](https://github.com/ax-llm/ax/issues/967)) ([#968](https://github.com/ax-llm/ax/issues/968)) ([329332f](https://github.com/ax-llm/ax/commit/329332f075f3bc97bb930cfbc4f49d9d5fa47619))
* **axir:** let sibling flow branches end with the same output ([#959](https://github.com/ax-llm/ax/issues/959)) ([aec76b0](https://github.com/ax-llm/ax/commit/aec76b0c442569fcfa36c81b24b15e8943665561))
* **axir:** preserve Gemini candidates and MCP SSE framing ([#969](https://github.com/ax-llm/ax/issues/969)) ([09e0fb9](https://github.com/ax-llm/ax/commit/09e0fb90b92ed16277958a2f49fa93e78bef801e))
* **gemini:** preserve candidate indexes and text parts ([#965](https://github.com/ax-llm/ax/issues/965)) ([7d2e80b](https://github.com/ax-llm/ax/commit/7d2e80b11e03cad1be8ef4e9ec8fb9698eb0c865)), closes [#961](https://github.com/ax-llm/ax/issues/961)
* **mcp:** keep Streamable HTTP SSE events whole when \r\n is split across chunks ([#961](https://github.com/ax-llm/ax/issues/961)) ([8827e11](https://github.com/ax-llm/ax/commit/8827e115fbe40602e1f4175f96fb2cdf00e7e9e9))
* **util:** cancel retried response bodies without blocking retries ([#964](https://github.com/ax-llm/ax/issues/964)) ([0880d60](https://github.com/ax-llm/ax/commit/0880d606267ecb3c55145032b5b142019056ddd5))

## [25.4.19](https://github.com/ax-llm/ax/compare/25.4.18...25.4.19) (2026-12-04)

### Features

* **axir:** check agent option shapes between TS and the ports in CI ([#941](https://github.com/ax-llm/ax/issues/941) class) ([#946](https://github.com/ax-llm/ax/issues/946)) ([7f246d2](https://github.com/ax-llm/ax/commit/7f246d26619854097c66e05f59a89b58408fab04))

### Bug Fixes

* **agent:** a bad discover() is the actor's step error in the ports, not a fatal one ([#950](https://github.com/ax-llm/ax/issues/950)) ([23f1c9b](https://github.com/ax-llm/ax/commit/23f1c9b6a42d80ff814a4e805686318a307ce3df))

## [25.4.18](https://github.com/ax-llm/ax/compare/25.4.17...25.4.18) (2026-12-02)

### Bug Fixes

* **agent:** list skillsCatalog entries without content; add opt-in responderMemories ([#941](https://github.com/ax-llm/ax/issues/941)) ([#943](https://github.com/ax-llm/ax/issues/943)) ([906f620](https://github.com/ax-llm/ax/commit/906f62064ef31b6bdcfbf864995fae13329b6c86))
* **agent:** match TS for agent option shapes the ports read from plain maps ([#941](https://github.com/ax-llm/ax/issues/941) audit) ([#945](https://github.com/ax-llm/ax/issues/945)) ([8f6b5c6](https://github.com/ax-llm/ax/commit/8f6b5c60c92866415d7dd88ad8debe78d6c61a45))
* **ai:** join streamed tool-call arguments when the first chunk has none ([#940](https://github.com/ax-llm/ax/issues/940)) ([#944](https://github.com/ax-llm/ax/issues/944)) ([db20bf6](https://github.com/ax-llm/ax/commit/db20bf6c99ecdb51eb7ade4d566010a160a0be64))
* **ai:** send string content on Workers AI tool-call messages ([#942](https://github.com/ax-llm/ax/issues/942)) ([7dd8f34](https://github.com/ax-llm/ax/commit/7dd8f347179911b80e564603443846fd2979ca17)), closes [#939](https://github.com/ax-llm/ax/issues/939)
* **axir:** event paths walk into lists in every port; reject unknown type_is names ([#947](https://github.com/ax-llm/ax/issues/947)) ([29c08bb](https://github.com/ax-llm/ax/commit/29c08bb64ebcf688a424bd5bc24e091e9bb45dbf)), closes [#945](https://github.com/ax-llm/ax/issues/945)

## [25.4.17](https://github.com/ax-llm/ax/compare/25.4.16...25.4.17) (2026-12-01)

### Features

* **axir:** per-stage actor instruction keys and responder cut-off retry in the ports ([#935](https://github.com/ax-llm/ax/issues/935)) ([ea08b63](https://github.com/ax-llm/ax/commit/ea08b63879b02579ac51277ac4c3c63403dcd145)), closes [#933](https://github.com/ax-llm/ax/issues/933) [#934](https://github.com/ax-llm/ax/issues/934) [#933](https://github.com/ax-llm/ax/issues/933) [#934](https://github.com/ax-llm/ax/issues/934)

### Bug Fixes

* **agent:** keep the output limit to runtimes that declare observation boundaries, and say when output was cut ([#930](https://github.com/ax-llm/ax/issues/930)) ([#931](https://github.com/ax-llm/ax/issues/931)) ([a607144](https://github.com/ax-llm/ax/commit/a607144733729baff460d959a19473c59287051e)), closes [#922](https://github.com/ax-llm/ax/issues/922) [#927](https://github.com/ax-llm/ax/issues/927)
* **agent:** make optimize('actor') tune text the actor actually sees ([#917](https://github.com/ax-llm/ax/issues/917)) ([#933](https://github.com/ax-llm/ax/issues/933)) ([414f187](https://github.com/ax-llm/ax/commit/414f18753357136dd30d14ff4f5ab21470617bd5))
* **agent:** retry a cut-off responder reply ([#934](https://github.com/ax-llm/ax/issues/934)) ([0afbe34](https://github.com/ax-llm/ax/commit/0afbe346a13a26e3cfc768ce612b0aa479080c37)), closes [#906](https://github.com/ax-llm/ax/issues/906)
* **gemini:** send a tool's text once ([#929](https://github.com/ax-llm/ax/issues/929)) ([#932](https://github.com/ax-llm/ax/issues/932)) ([8cf2610](https://github.com/ax-llm/ax/commit/8cf2610bd67569b1b2efeab32db80372ee52a38f))

### Performance Improvements

* **ci:** cut the C++ conformance run ~8x and trim Rust/Java CI overhead ([#936](https://github.com/ax-llm/ax/issues/936)) ([78a170b](https://github.com/ax-llm/ax/commit/78a170b9d384a733d0dc0644d64972b1c82a18f0))
* **ci:** speed up provenance audit, Rust runtime hot paths and Java gate JVMs ([#937](https://github.com/ax-llm/ax/issues/937)) ([44b6a9e](https://github.com/ax-llm/ax/commit/44b6a9e693b54123e2cdb9033a9efe4782acdc98))

## [25.4.16](https://github.com/ax-llm/ax/compare/25.4.15...25.4.16) (2026-11-30)

### Bug Fixes

* **agent:** honor runtimes that do not declare observation boundaries ([#927](https://github.com/ax-llm/ax/issues/927)) ([f1f5d08](https://github.com/ax-llm/ax/commit/f1f5d082657271a146987945fbb1582ade47d850))

## [25.4.15](https://github.com/ax-llm/ax/compare/25.4.14...25.4.15) (2026-11-29)

### Features

* preserve multimodal tool results across Ax languages ([#925](https://github.com/ax-llm/ax/issues/925)) ([4e5842d](https://github.com/ax-llm/ax/commit/4e5842d26f701a876fc7ccb8959551c4d98ed2c0)), closes [#496](https://github.com/ax-llm/ax/issues/496)

### Bug Fixes

* **release:** generate the upcoming changelog range ([#924](https://github.com/ax-llm/ax/issues/924)) ([118ccc8](https://github.com/ax-llm/ax/commit/118ccc8376e3e004d4085e7853f5abbc299a6926))

## [25.4.14](https://github.com/ax-llm/ax/compare/25.4.13...25.4.14) (2026-11-28)

### Features

* **bedrock:** add GPT-6.2 Sol and GPT-6.2 Astra to AxAIBedrock ([#921](https://github.com/ax-llm/ax/issues/921)) ([703f23f](https://github.com/ax-llm/ax/commit/703f23f20ab113da8fcbff650f163cf8039a9ef3))
* complete execution guard and AxIR backlog parity ([#922](https://github.com/ax-llm/ax/issues/922)) ([7764cd1](https://github.com/ax-llm/ax/commit/7764cd1f9136d3de0ec52b351ff92222f75e9424))

### Bug Fixes

* **agent:** forward contextOptions.description to distiller ([#919](https://github.com/ax-llm/ax/issues/919)) ([e586d0d](https://github.com/ax-llm/ax/commit/e586d0d651c588d41c61166b107f4bd1843c87cc))
* **util:** treat falsy values and keys as real LRU cache entries ([#916](https://github.com/ax-llm/ax/issues/916)) ([f60ce12](https://github.com/ax-llm/ax/commit/f60ce12a5a7a0de6d7bf420400ca77934ea61504))

## [25.4.13](https://github.com/ax-llm/ax/compare/25.4.12...25.4.13) (2026-11-18)

### Features

* **agent:** raise the default maxRuntimeChars from 3,000 to 12,000 ([#910](https://github.com/ax-llm/ax/issues/910)) ([5706a70](https://github.com/ax-llm/ax/commit/5706a70d2270b68bced7d3946dede3753bcba099))
* **axir:** add ordinary F1 to the generated packages ([#911](https://github.com/ax-llm/ax/issues/911)) ([3a238a7](https://github.com/ax-llm/ax/commit/3a238a79202f3b28139f67da3be48879f354cab2))
* **deepseek:** add deepseek-flash (V4.1-Flash) and make it the default ([#908](https://github.com/ax-llm/ax/issues/908)) ([29a8f86](https://github.com/ax-llm/ax/commit/29a8f869fe7b3fab7bdf4eb2de2ba4e5de6472ee))

### Bug Fixes

* **agent:** react to fresh evidence and compact older observations ([#913](https://github.com/ax-llm/ax/issues/913)) ([1699370](https://github.com/ax-llm/ax/commit/1699370109d0db35966a0c616e70a8796a8be7df))
* **agent:** retry cut-off actor replies and keep the distiller from adding requirements ([#906](https://github.com/ax-llm/ax/issues/906)) ([b637b10](https://github.com/ax-llm/ax/commit/b637b105ab1d3e4aed36a0171a53e9bea7dc39c2))
* **axir:** retry cut-off actor replies in the five generated languages ([#912](https://github.com/ax-llm/ax/issues/912)) ([03b1d87](https://github.com/ax-llm/ax/commit/03b1d8701c5d0f52b8551e94a1c85be0512793fc))
* **axir:** port RLM observation feedback and compaction to the generated runtimes ([#914](https://github.com/ax-llm/ax/pull/914))
* **funcs:** reject Docker image pull stream errors ([#909](https://github.com/ax-llm/ax/issues/909)) ([4717167](https://github.com/ax-llm/ax/commit/4717167906ed7dc69cffb15e8f06e4cdea1b82d8))
* **funcs:** stop containers using Docker list states ([#907](https://github.com/ax-llm/ax/issues/907)) ([57171e6](https://github.com/ax-llm/ax/commit/57171e62b76931a4f7d28b4a0a578f1b2147a9da))

## [25.4.12](https://github.com/ax-llm/ax/compare/25.4.11...25.4.12) (2026-11-16)

### Bug Fixes

* **axir:** validate event identity fields across generated runtimes ([#902](https://github.com/ax-llm/ax/issues/902)) ([13f264b](https://github.com/ax-llm/ax/commit/13f264b2b1652aced68dcece75390ab9cc75f519))
* **deepseek:** send max_tokens so the output limit is enforced ([#904](https://github.com/ax-llm/ax/issues/904)) ([8888263](https://github.com/ax-llm/ax/commit/88882632282d15f9c17181cd863fe12eeabd82df))
* **eval:** keep F1 finite for constructor tokens ([#898](https://github.com/ax-llm/ax/issues/898)) ([60e0e6a](https://github.com/ax-llm/ax/commit/60e0e6a12d7781d294d09acdbc041c94bf7ccdad))
* **event:** reject non-string envelope id/source/type with a clear error ([#901](https://github.com/ax-llm/ax/issues/901)) ([71900b8](https://github.com/ax-llm/ax/commit/71900b89b7bbd92915494f2b2d97f1853e91a7f8))
* **funcs:** forward embedding callback context consistently ([#899](https://github.com/ax-llm/ax/issues/899)) ([71372a3](https://github.com/ax-llm/ax/commit/71372a30d3eb8cdd5ea9d24a1c3a42595398c7a1))
* **util:** preserve regex and division boundaries across runtimes ([#903](https://github.com/ax-llm/ax/issues/903)) ([a3f7abc](https://github.com/ax-llm/ax/commit/a3f7abc93423104db349f8630f9693a8626f7105))

## [25.4.11](https://github.com/ax-llm/ax/compare/25.4.10...25.4.11) (2026-11-15)

### Features

* add Gemini 4 Hydrogen across Ax languages ([#892](https://github.com/ax-llm/ax/issues/892)) ([0df7042](https://github.com/ax-llm/ax/commit/0df70420a4a8cc77eafe97f399a7a344ec247e72))
* **anthropic:** add native document citations to chat and generation ([#895](https://github.com/ax-llm/ax/issues/895)) ([5736c56](https://github.com/ax-llm/ax/commit/5736c56dde36a30a97dd5adaefdd7636e2e990f8))
* **axir:** port document citations and shared-reference output ([#896](https://github.com/ax-llm/ax/issues/896)) ([2142f57](https://github.com/ax-llm/ax/commit/2142f5713a622fe2d4d564f078c395405bbb8956))

### Bug Fixes

* **agent:** keep a value shared by two siblings from reading as a cycle ([#893](https://github.com/ax-llm/ax/issues/893)) ([b0014b8](https://github.com/ax-llm/ax/commit/b0014b8704cf9ce773e6498f3361d9a51288d017))
* **anthropic:** keep document citations instead of dropping them ([#894](https://github.com/ax-llm/ax/issues/894)) ([144d17e](https://github.com/ax-llm/ax/commit/144d17e620d7a8b809e71114a986064618ff49ee))
* **axgen:** preserve streamed text accompanying tool calls ([#887](https://github.com/ax-llm/ax/issues/887)) ([282da19](https://github.com/ax-llm/ax/commit/282da191feba977b36500a14854e52ef266fb35b))
* **axir:** preserve text alongside streamed tool calls ([#891](https://github.com/ax-llm/ax/issues/891)) ([084c7b8](https://github.com/ax-llm/ax/commit/084c7b893f5a7d2215e8f6d331596f2af98ef98f))

## [25.4.11](https://github.com/ax-llm/ax/compare/25.4.10...25.4.11) (2026-11-14)

### Features

* add Gemini 4 Hydrogen across Ax languages ([#892](https://github.com/ax-llm/ax/pull/892)) ([0df7042](https://github.com/ax-llm/ax/commit/0df70420a4a8cc77eafe97f399a7a344ec247e72))
* **anthropic:** add native document citations to chat and generation ([#895](https://github.com/ax-llm/ax/pull/895)) ([5736c56](https://github.com/ax-llm/ax/commit/5736c56dde36a30a97dd5adaefdd7636e2e990f8))
* **axir:** port document citations and shared-reference output ([#896](https://github.com/ax-llm/ax/pull/896)) ([2142f57](https://github.com/ax-llm/ax/commit/2142f5713a622fe2d4d564f078c395405bbb8956))

### Bug Fixes

* **agent:** keep a value shared by two siblings from reading as a cycle ([#893](https://github.com/ax-llm/ax/pull/893)) ([b0014b8](https://github.com/ax-llm/ax/commit/b0014b8704cf9ce773e6498f3361d9a51288d017))
* **anthropic:** keep document citations instead of dropping them ([#894](https://github.com/ax-llm/ax/pull/894)) ([144d17e](https://github.com/ax-llm/ax/commit/144d17e620d7a8b809e71114a986064618ff49ee))
* **axgen:** preserve streamed text accompanying tool calls ([#887](https://github.com/ax-llm/ax/pull/887)) ([282da19](https://github.com/ax-llm/ax/commit/282da191feba977b36500a14854e52ef266fb35b))
* **axir:** preserve text alongside streamed tool calls ([#891](https://github.com/ax-llm/ax/pull/891)) ([084c7b8](https://github.com/ax-llm/ax/commit/084c7b893f5a7d2215e8f6d331596f2af98ef98f))


## [25.4.10](https://github.com/ax-llm/ax/compare/25.4.9...25.4.10) (2026-11-12)

### Features

* **ai:** add Google Gemini Decisions in TypeScript, Python, Java, C++, Go, and Rust, including native questions, multimodal inputs, decision evidence, and runnable examples ([#890](https://github.com/ax-llm/ax/pull/890)).

### Bug Fixes

* **ax:** preserve Zod 4 array element types and enum options while retaining validation flags and transforms ([#886](https://github.com/ax-llm/ax/pull/886)).

### Generated-language parity

* **axir:** verify the corresponding native array and enum behavior with seven conformance cases across Python, Java, C++, Go, and Rust, and document the TypeScript-only Zod bridge ([#888](https://github.com/ax-llm/ax/pull/888)).

## [25.4.9](https://github.com/ax-llm/ax/compare/25.4.8...25.4.9) (2026-11-06)

### Features

* **examples:** add authenticated local Sem MCP lookup ([#880](https://github.com/ax-llm/ax/issues/880)) ([e311879](https://github.com/ax-llm/ax/commit/e31187998320e91b4bde725a43a4b5145591f979))

### Bug Fixes

* **anthropic:** omit empty text from thinking replay ([#876](https://github.com/ax-llm/ax/issues/876)) ([bf7bca1](https://github.com/ax-llm/ax/commit/bf7bca1b16b9a069b65d8b0884ec844712fe33ab))
* **axir:** match unknown-tool results and thinking replay caching ([#883](https://github.com/ax-llm/ax/issues/883)) ([6bf6997](https://github.com/ax-llm/ax/commit/6bf699777923f91e19e5dd3e5048b348a2292c17))
* **skills:** skip automatic setup for transitive and global installs ([#881](https://github.com/ax-llm/ax/issues/881)) ([60d8b7b](https://github.com/ax-llm/ax/commit/60d8b7b102d44ae4bfbf09a16f23916ccabf0fee))

## [25.4.8](https://github.com/ax-llm/ax/compare/25.4.7...25.4.8) (2026-11-03)

### Bug Fixes

* **dsp:** answer an unknown tool name with a per-call error result ([#878](https://github.com/ax-llm/ax/issues/878)) ([761c5ae](https://github.com/ax-llm/ax/commit/761c5ae611a29b509ce627d5d63e225a1be91c54))

## [25.4.8](https://github.com/ax-llm/ax/compare/25.4.7...25.4.8) (2026-11-03)

### Bug Fixes

* **Function calling:** Answer a call to an unregistered tool name with an error result for that call alone, listing the available functions, instead of abandoning the batch. The other calls in the batch still run and keep their results, and every call is answered before the model tries again, so providers that require a result for each tool call, such as Anthropic, no longer reject the retried request ([#878](https://github.com/ax-llm/ax/pull/878)).

### Generated-language parity

* Add the open backlog entry for the unknown-tool error result. Python, Java, C++, Go, and Rust keep the previous raise-and-retry behavior until it is ported ([#878](https://github.com/ax-llm/ax/pull/878)).

## [25.4.7](https://github.com/ax-llm/ax/compare/25.4.6...25.4.7) (2026-10-29)

### Features

* **Optimization:** Report `baselineScore` and `baselineScores` for the original program before bootstrap, using the same held-out validation subset and scoring rules as the final result. Apply this behavior to TypeScript, Python, Java, C++, Go, and Rust ([#869](https://github.com/ax-llm/ax/issues/869), [#872](https://github.com/ax-llm/ax/pull/872)).
* **Generated optimizers:** Evaluate native Go programs in `Optimize`, and add Rust `optimize_with_client` for provider-backed evaluation. Keep validation budgets, training demonstrations, public examples, and language documentation synchronized ([#872](https://github.com/ax-llm/ax/pull/872)).

### Bug Fixes

* **Generation:** Remove provisional refused content and thinking before retrying while retaining completed tool turns. Verify forward and streaming behavior across all six languages ([#871](https://github.com/ax-llm/ax/pull/871), [#872](https://github.com/ax-llm/ax/pull/872)).
* **Windows MCP:** Start `.cmd` and `.bat` stdio servers, including `npx`, using the child environment's PATH and PATHEXT ([#870](https://github.com/ax-llm/ax/pull/870)).

### Generated-language parity

* Complete the optimizer baseline and refusal retry backlog entries with TypeScript-derived conformance tests. The AxIR backlog has no open entries ([#872](https://github.com/ax-llm/ax/pull/872)).

## [25.4.6](https://github.com/ax-llm/ax/compare/25.4.5...25.4.6) (2026-10-26)

### Features

* **Bedrock:** Add Claude Haiku 5.5 to the AWS Bedrock provider ([#865](https://github.com/ax-llm/ax/pull/865)).

### Bug Fixes

* **Go agents:** Preserve `AxGenerateError`, nested provider causes, HTTP status, and request metadata through forward and streaming calls ([#831](https://github.com/ax-llm/ax/issues/831), [#866](https://github.com/ax-llm/ax/pull/866)).
* **Bedrock OpenAI:** Apply model-specific reasoning and native structured-output rules, reject unsupported function-tool combinations, and validate service tiers in TypeScript and all five generated languages ([#679](https://github.com/ax-llm/ax/issues/679), [#866](https://github.com/ax-llm/ax/pull/866)).

### Documentation

* Reconcile the implemented G1 real-engine checks and G5 behavioral-parity ledger with their current CI wiring ([#807](https://github.com/ax-llm/ax/issues/807)).

## [25.4.5](https://github.com/ax-llm/ax/compare/25.4.4...25.4.5) (2026-10-21)

### Generated-language parity

* Preserve quoted text, escaped quotes, and punctuation while repairing partial streamed JSON in Python, Java, C++, Go, and Rust.
* Route audio-output requests using output capabilities, merge supported output formats, and report input and output requirements separately.
* Interrupt MCP reconnect waits promptly when closing generated transports.
* Add a shared novel F1/recall metric with token-overlap counting, Unicode normalization, and finite scores for empty filtered inputs.
* Cover Gemini context-cache instruction ordering across all five generated languages, including instructions after the cache breakpoint.

All five AxIR backlog entries are complete; there are no open entries. Public package APIs, runnable examples, and language documentation are updated together ([#862](https://github.com/ax-llm/ax/pull/862)).

## [25.4.4](https://github.com/ax-llm/ax/compare/25.4.3...25.4.4) (2026-10-20)

### Bug Fixes

* **gemini:** preserve every system message in context caches ([#851](https://github.com/ax-llm/ax/issues/851)) ([98ab9bd](https://github.com/ax-llm/ax/commit/98ab9bd4be327180fbaf2e43c8e9e596422f8f80))

## [25.4.4](https://github.com/ax-llm/ax/compare/25.4.3...25.4.4) (2026-10-21)

### Bug Fixes

* **gemini:** preserve every system message in context caches, matching uncached requests and retaining instructions on both sides of the cache breakpoint ([#851](https://github.com/ax-llm/ax/pull/851)).

### Tests

* Cover abort-signal fallback listener cleanup and first-abort reason preservation ([#859](https://github.com/ax-llm/ax/pull/859)).
* Cover decoder-polyfill UTF-8 buffering and final incomplete-sequence flushing ([#860](https://github.com/ax-llm/ax/pull/860)).

The Gemini fix applies to TypeScript. Generated-language parity remains tracked in the AxIR backlog; existing provider caches need expiry or recreation to receive the corrected instructions.

## [25.4.3](https://github.com/ax-llm/ax/compare/25.4.2...25.4.3) (2026-10-18)

### Bug Fixes

* **ai:** honor generated-audio output routing and compatibility accounting, and aggregate formats only from output-capable providers ([#857](https://github.com/ax-llm/ax/pull/857)).
* **eval:** compute novel F1 token overlap and finite empty-input scores ([#856](https://github.com/ax-llm/ax/pull/856)).
* **mcp:** clear ping timeout timers and remove completed listening-delay abort listeners ([#847](https://github.com/ax-llm/ax/pull/847)).
* **util:** preserve string text while repairing partial streamed JSON ([#846](https://github.com/ax-llm/ax/pull/846)).

The fixes above apply to TypeScript. Generated-language follow-ups are recorded in the AxIR backlog.

## [25.4.2](https://github.com/ax-llm/ax/compare/25.4.1...25.4.2) (2026-10-17)

### Features

* **skills:** bundle guides behind one entry point and persist install preferences ([#854](https://github.com/ax-llm/ax/pull/854)) ([3758f79](https://github.com/ax-llm/ax/commit/3758f7917fb4bb4d72ee53df277550c63b0489cf))

## [25.4.1](https://github.com/ax-llm/ax/compare/25.4.0...25.4.1) (2026-10-15)

### Features

* **axir:** complete Jev image and Box parity ([#852](https://github.com/ax-llm/ax/pull/852)) ([be70f22](https://github.com/ax-llm/ax/commit/be70f220740ec7458a9af28525ac4fdf18fe250d))

## [25.4.0](https://github.com/ax-llm/ax/compare/25.3.2...25.4.0) (2026-10-15)

### Features

* **typesafe:** support Jev images and box signatures in TypeScript ([#848](https://github.com/ax-llm/ax/pull/848)) ([e62bbce](https://github.com/ax-llm/ax/commit/e62bbcef83d7fd5b8a0069ef043e03b0fee123c2))

## [25.3.2](https://github.com/ax-llm/ax/compare/25.3.1...25.3.2) (2026-10-13)

### Features

* **examples:** add keyless Parallel Search MCP example ([#829](https://github.com/ax-llm/ax/pull/829)) ([9d7225e](https://github.com/ax-llm/ax/commit/9d7225e0fe9e7ef9480e336c98c59722d5dc3132))

### Bug Fixes

* **ai:** complete GPT-6.1 Sol and Bedrock provider parity ([#840](https://github.com/ax-llm/ax/pull/840)) ([ee43f3e](https://github.com/ax-llm/ax/commit/ee43f3e4026457411e516307a6b804199627e286)), closes [#836](https://github.com/ax-llm/ax/pull/836) [#838](https://github.com/ax-llm/ax/pull/838)
* **anthropic:** retain cumulative streamed input and cache usage ([#842](https://github.com/ax-llm/ax/pull/842)) ([1982a12](https://github.com/ax-llm/ax/commit/1982a12d5f080cfc35795ccd092f27867c0ca7c7))
* **axir:** complete provider stream usage parity across languages ([#844](https://github.com/ax-llm/ax/pull/844)) ([00e7b0c](https://github.com/ax-llm/ax/commit/00e7b0cbc05a6fc9a510e5a50b65021f10a30266))
* **openai:** clear Responses usage when a new stream starts ([#843](https://github.com/ax-llm/ax/pull/843)) ([80d7a3f](https://github.com/ax-llm/ax/commit/80d7a3f6d0c4023063c12e788b5622ab6e2c5b1d))
* **openai:** map incomplete Responses by reason and retain usage ([#841](https://github.com/ax-llm/ax/pull/841)) ([3b706b2](https://github.com/ax-llm/ax/commit/3b706b201c7fb1e06f58c76d2359103d24aeaa22))

## [25.3.1](https://github.com/ax-llm/ax/compare/25.3.0...25.3.1) (2026-10-13)

### Bug Fixes

* preserve code and string literals across generated languages ([#837](https://github.com/ax-llm/ax/pull/837)) ([898a8f8](https://github.com/ax-llm/ax/commit/898a8f8102505218235c8eb8c24aaf1009cf9ee8))

## [25.3.0](https://github.com/ax-llm/ax/compare/25.2.1...25.3.0) (2026-10-11)

### Features

* add decision evidence and rubric scores to Ax signatures ([#832](https://github.com/ax-llm/ax/issues/832)) ([5c2b83f](https://github.com/ax-llm/ax/commit/5c2b83f1718db934f432f804cf09a674c419481e))

## [25.3.0](https://github.com/ax-llm/ax/compare/25.2.1...25.3.0) (2026-10-11)

### Features

* add decision evidence and rubric scores to Ax signatures ([#832](https://github.com/ax-llm/ax/pull/832)) ([5c2b83f](https://github.com/ax-llm/ax/commit/5c2b83f1718db934f432f804cf09a674c419481e))

## [25.2.1](https://github.com/ax-llm/ax/compare/25.2.0...25.2.1) (2026-10-08)

### Features

* support Claude Haiku 5.5 across all languages ([#827](https://github.com/ax-llm/ax/pull/827)) ([baa8adf](https://github.com/ax-llm/ax/commit/baa8adf616706e10a79fe91c743c6b58640fbbd0))

## [25.2.0](https://github.com/ax-llm/ax/compare/25.1.1...25.2.0) (2026-10-07)

### Features

* **axir:** support OpenAI Decisions in all five generated languages ([#825](https://github.com/ax-llm/ax/issues/825)) ([b32f50f](https://github.com/ax-llm/ax/commit/b32f50f5ed7df4e6e92047e74813d88bf58b0f6e))

## [25.2.0](https://github.com/ax-llm/ax/compare/25.1.1...25.2.0) (2026-10-07)

### Features

* **axir:** support OpenAI Decisions in all five generated languages ([#825](https://github.com/ax-llm/ax/pull/825)) ([b32f50f](https://github.com/ax-llm/ax/commit/b32f50f5ed7df4e6e92047e74813d88bf58b0f6e))

## [25.1.1](https://github.com/ax-llm/ax/compare/25.1.0...25.1.1) (2026-10-07)

### Bug Fixes

* **ai:** merge refreshed credential headers case-insensitively ([#823](https://github.com/ax-llm/ax/pull/823)) ([d08f1b9](https://github.com/ax-llm/ax/commit/d08f1b9ccb0859f4f3952da083ea0dc1a9edecbb))

## [25.1.0](https://github.com/ax-llm/ax/compare/25.0.1...25.1.0) (2026-10-07)

### Features

* **ai:** add OpenAI Decisions provider and native client ([#820](https://github.com/ax-llm/ax/pull/820)) ([c34653a](https://github.com/ax-llm/ax/commit/c34653ab97c5f06e35a7f26e8d1612e3dcdbd832))

### Bug Fixes

* **release:** pin Maven and recover Java from release tags ([#819](https://github.com/ax-llm/ax/pull/819)) ([458f273](https://github.com/ax-llm/ax/commit/458f27373c72edf7505410bc40b7f925826f9af1))

## [25.0.1](https://github.com/ax-llm/ax/compare/25.0.0...25.0.1) (2026-10-06)

### Features

* **ai:** add Claude Sonnet 5.5 ([6bd317e](https://github.com/ax-llm/ax/commit/6bd317e840328e25c91267da7f92bb80e852f814))
* **ai:** add TypeScript-only Chrome Built-in AI provider ([#794](https://github.com/ax-llm/ax/issues/794)) ([e0ff075](https://github.com/ax-llm/ax/commit/e0ff075c3ba572bfe94cf277336a00479d51206d))
* **bedrock:** add Claude Sonnet 5.5 and GPT-6.1 Sol to AxAIBedrock ([#813](https://github.com/ax-llm/ax/issues/813)) ([ab0a8d9](https://github.com/ax-llm/ax/commit/ab0a8d9d9d7b28b19c8333bd23cd7550f341bd41))

### Bug Fixes

* **anthropic:** preserve signed thinking and append-only Sonnet history ([06a1561](https://github.com/ax-llm/ax/commit/06a156189b54a22a4cfbe3b45d6101f0f02396fa))
* **axir:** port Sonnet 5.5 across generated clients ([#817](https://github.com/ax-llm/ax/issues/817)) ([f1c036c](https://github.com/ax-llm/ax/commit/f1c036c7ede4af99eb3118e8a11bf068c45ed7b9))
* **axir:** refresh Sonnet 5.5 catalog data and generated packages ([43cae59](https://github.com/ax-llm/ax/commit/43cae59f9c825ceca4662e83da9fd3e69a81ab2d))
* **event:** recheck dedupe after waiting for inbox capacity ([#811](https://github.com/ax-llm/ax/issues/811)) ([cd27701](https://github.com/ax-llm/ax/commit/cd27701d9bed98422d57a6946200df7c44b8eadb))
* **memory:** keep opaque replay blocks separate ([5edc31f](https://github.com/ax-llm/ax/commit/5edc31fd54e77e50a162b6c668ca1d125583b9ec))

* **bedrock:** fix Titan embedding batches ([#808](https://github.com/ax-llm/ax/pull/808)).
* **aisdk:** preserve file parts in the AI SDK adapter ([#809](https://github.com/ax-llm/ax/pull/809)).
* **mcp:** settle pending stdio calls when the child process exits ([#810](https://github.com/ax-llm/ax/pull/810)).

### Performance Improvements

* **ci:** shorten full CI with parallel conformance and isolated mutations ([#798](https://github.com/ax-llm/ax/issues/798)) ([16514d9](https://github.com/ax-llm/ax/commit/16514d982f49a5448da6d6fdd0b07d642d42bed7))

## [25.0.0](https://github.com/ax-llm/ax/compare/24.0.24...25.0.0) (2026-09-30)

### ⚠ BREAKING CHANGES

* Ax 25 changes generated-language defaults and removes deprecated compatibility surfaces. Upgrade instructions for all 19 queued changes and the held agent/tool-result changes are in the [Ax 25 migration guide](docs/MIGRATION_25.md).
* **rust:** add native causes and forward-option caches (#782)
* **ai:** remove responseFormatWithFunctions from feature objects
and select structuredOutputMode on the program when necessary. Provider
profiles must use a supported authentication method.
* **axir:** complete held agent parity and audit follow-ups for Ax 25 (#780)
* **axir:** reject malformed function calls by default (#776)
* **axir:** match TypeScript tool-result formatting across ports (#774)

### Features

* **ai:** remove ignored provider options for Ax 25 ([#773](https://github.com/ax-llm/ax/issues/773)) ([6165d13](https://github.com/ax-llm/ax/commit/6165d13a1050587dd525a6de7a8efcc75fc60362))
* **axir:** complete held agent parity and audit follow-ups for Ax 25 ([#780](https://github.com/ax-llm/ax/issues/780)) ([7278845](https://github.com/ax-llm/ax/commit/72788456546f95dc07e5cf4ae210ea5a8b747b6f))
* **axir:** match TypeScript tool-result formatting across ports ([#774](https://github.com/ax-llm/ax/issues/774)) ([9084e4a](https://github.com/ax-llm/ax/commit/9084e4a920e78106bc8634dfb366bb5caad16a22))
* **axir:** reject malformed function calls by default ([#776](https://github.com/ax-llm/ax/issues/776)) ([c0b8631](https://github.com/ax-llm/ax/commit/c0b863180c85bd8bfe9dbb92913ce6fe1c522178))
* enable Ax 25 breaking defaults across languages ([#791](https://github.com/ax-llm/ax/issues/791)) ([0bc7d91](https://github.com/ax-llm/ax/commit/0bc7d9146418cb421042cb3d2bdcb146f8f807c5))
* **rust:** add native causes and forward-option caches ([#782](https://github.com/ax-llm/ax/issues/782)) ([d72e4f0](https://github.com/ax-llm/ax/commit/d72e4f00b88dd422985623e6e87318a58d50a080))

### Bug Fixes

* **ai:** preserve embedding router keys across all languages ([#783](https://github.com/ax-llm/ax/issues/783)) ([cc2f4b2](https://github.com/ax-llm/ax/commit/cc2f4b255d672d35dd60dddc7098dc6584f00ec4))
* **axir:** match native-session response budgets to TypeScript ([#772](https://github.com/ax-llm/ax/issues/772)) ([55ec191](https://github.com/ax-llm/ax/commit/55ec191747cc92ed5a0bed13db7f341058f88ba9))
* **axir:** match TypeScript request-layer retries across ports ([#775](https://github.com/ax-llm/ax/issues/775)) ([234a289](https://github.com/ax-llm/ax/commit/234a289a1418ea4829d40d17ec4eea604abb8a0d))
* **axir:** split cached and dynamic actor prompts ([#784](https://github.com/ax-llm/ax/issues/784)) ([41886d7](https://github.com/ax-llm/ax/commit/41886d7369e2d92914eb18c8b08724f422ea8e6a))

## [24.0.24](https://github.com/ax-llm/ax/compare/24.0.23...24.0.24) (2026-09-27)

### Features

* **axir:** AxAgent streamingForward in all five ports; streamingForward reports per-stage run-control paths (3a) ([#738](https://github.com/ax-llm/ax/issues/738)) ([b74e75f](https://github.com/ax-llm/ax/commit/b74e75f7174edbe7dd49554b49c20d0c7cde56d8)), closes [#737](https://github.com/ax-llm/ax/issues/737)
* **axir:** AxFlow cachingFunction in all five ports; a flow cache hit records no span; TS keys a node-less flow the same on every call (2d2) ([#740](https://github.com/ax-llm/ax/issues/740)) ([1a0abc8](https://github.com/ax-llm/ax/commit/1a0abc8e901ddb47219cfd7210fdc8dc3c3ae119))
* **axir:** AxGen audio outputs render through speak() behind renderAudio in all five ports ([#736](https://github.com/ax-llm/ax/issues/736)) ([d023f67](https://github.com/ax-llm/ax/commit/d023f6756754927bbdeda17825b5b691b8a315fc))
* **axir:** media inputs, speak() and agent audio outputs match TypeScript in all five ports; TS image detail, file filename, pcm and input_audio fixes (5b) ([#743](https://github.com/ax-llm/ax/issues/743)) ([4e8772b](https://github.com/ax-llm/ax/commit/4e8772b23d9c8b29dc34c6b5fb4932c82ff3aa84))
* **axir:** opt-in TypeScript date parsing (parseDates) in the ports; time-zone abbreviations at literal offsets ([#734](https://github.com/ax-llm/ax/issues/734)) ([9de72ce](https://github.com/ax-llm/ax/commit/9de72cef37a7503777968051a6d9750ae45b02d5)), closes [86-#89](https://github.com/ax-llm/86-/issues/89)
* **axir:** public streaming and field-processor APIs for Java, C++ and Rust; early stop reports aborted ([#730](https://github.com/ax-llm/ax/issues/730)) ([a88d66f](https://github.com/ax-llm/ax/commit/a88d66ffa9e2ff01cfab4530a32b889d588e67e7)), closes [#729](https://github.com/ax-llm/ax/issues/729)
* **axir:** TypeScript AxGen streaming deltas in all five ports ([#724](https://github.com/ax-llm/ax/issues/724)) ([737f263](https://github.com/ax-llm/ax/commit/737f263c6b72edd66b19e73694fad66c48f45a52))
* **axir:** TypeScript's AxGen cachingFunction in all five ports; a cache hit records no span (2d) ([#733](https://github.com/ax-llm/ax/issues/733)) ([da28673](https://github.com/ax-llm/ax/commit/da28673f86fca97bbd69a2315d7d0d5479f7b9dd))
* **rust:** name the agent playbook student; stream_http_roundtrip checks order, not timing (2f4a) ([#745](https://github.com/ax-llm/ax/issues/745)) ([36219ec](https://github.com/ax-llm/ax/commit/36219ec0ed3b4deb23a858ad60f20b762ccf9ca6))

### Bug Fixes

* **ai,axir:** Anthropic and Gemini sampling follow the probed APIs, temperature 1 where it is the only value, warn instead of dropping silently (6b) ([#750](https://github.com/ax-llm/ax/issues/750)) ([dbb2903](https://github.com/ax-llm/ax/commit/dbb2903f38124f9d57895b861652b67326cff6db)), closes [#738](https://github.com/ax-llm/ax/issues/738) [735/#739](https://github.com/735/ax/issues/739)
* **ai,axir:** one JS text spec for string.format/str; chat messages and nameless calls fail as in TS (2f5) ([#754](https://github.com/ax-llm/ax/issues/754)) ([7d36daf](https://github.com/ax-llm/ax/commit/7d36daf9275a71493fc6081389e825470870d398))
* **ai,axir:** per-call timeoutMs, per-call Vertex beta and Responses prompt_cache_key in the ports; TS keeps the service cache key on GPT-6 (audit follow-ups) ([#761](https://github.com/ax-llm/ax/issues/761)) ([ccee3bd](https://github.com/ax-llm/ax/commit/ccee3bda236e6ee3a0295db26dec084dc0b4e2fd))
* **ai,axir:** send explicit sampling values the model accepts, warn when dropping; keep credentials with their provider (6) ([#741](https://github.com/ax-llm/ax/issues/741)) ([6a81fa0](https://github.com/ax-llm/ax/commit/6a81fa0f1280b15b8732ec19ae163b93e35529fd))
* **ai:** keep the deprecated responseFormatWithFunctions flag source-compatible ([#721](https://github.com/ax-llm/ax/issues/721)) ([b837d2f](https://github.com/ax-llm/ax/commit/b837d2fa6672d9b92cceb546f3612dcf1fbe7b98)), closes [#717](https://github.com/ax-llm/ax/issues/717)
* **ai:** sort context-cache stableStringify keys by code point ([#764](https://github.com/ax-llm/ax/issues/764)) ([730ca7b](https://github.com/ax-llm/ax/commit/730ca7b3f4eb0908928c248fde915dc37835fa00))
* AxGen failure messages, validation, strictMode and functionCot parity (TypeScript fixes, ports follow) ([#729](https://github.com/ax-llm/ax/issues/729)) ([cf4d697](https://github.com/ax-llm/ax/commit/cf4d6979b215a9481f6ca389a7a2b943057899b3))
* AxGen stream and non-stream parity (TypeScript fixes, ports follow) ([#725](https://github.com/ax-llm/ax/issues/725)) ([167d58d](https://github.com/ax-llm/ax/commit/167d58d44dbacb6cf29d34103fc1da21911ebf92))
* **axgen:** let a later step replace earlier output and keep delta versions monotonic ([#720](https://github.com/ax-llm/ax/issues/720)) ([e803438](https://github.com/ax-llm/ax/commit/e803438d334604eaabc13efca9de13e12d4699c1))
* **axir:** a native chat session per AxGen request, and streaming deltas under sessions, in the ports (3b-2) ([#769](https://github.com/ax-llm/ax/issues/769)) ([eb76af7](https://github.com/ax-llm/ax/commit/eb76af7c3b3545211ccbcd96ab49dafa7276804a))
* **axir:** a pending run control update continues the AxGen step loop in the ports (2g) ([#737](https://github.com/ax-llm/ax/issues/737)) ([b76af5f](https://github.com/ax-llm/ax/commit/b76af5f48b09367f0a88d66343a6529fa20671e5))
* **axir:** ACE teacher prompts, required inputs, Rust titles and the Rust agent playbook seed match TypeScript ([#732](https://github.com/ax-llm/ax/issues/732)) ([b959f84](https://github.com/ax-llm/ax/commit/b959f844443e1351ec40ff1caf06dabc13bc3e5d))
* **axir:** an agent's stages follow each run's runtime (constructor, else forward call) ([#746](https://github.com/ax-llm/ax/issues/746)) ([bc8d9d0](https://github.com/ax-llm/ax/commit/bc8d9d0dc0e28e56c18070148115035d56c50b0a))
* **axir:** AxGen constructor run and service options apply to every forward in TS and all five ports; Rust AxGen::with_control (audit) ([#744](https://github.com/ax-llm/ax/issues/744)) ([98e5718](https://github.com/ax-llm/ax/commit/98e57186ab3012f6beef14b4a77767b01b447ee4))
* **axir:** embed gemini-embedding-2 on Vertex through global :embedContent ([#718](https://github.com/ax-llm/ax/issues/718)) ([3cf10a6](https://github.com/ax-llm/ax/commit/3cf10a6e022146b06dda420f5b2bd9227e1ad20f))
* **axir:** escape control characters in Go, C++ and Java wire JSON ([#722](https://github.com/ax-llm/ax/issues/722)) ([b4934a3](https://github.com/ax-llm/ax/commit/b4934a3b755f9ed7d10dfd66fb1e69cdac8046f6))
* **axir:** evaluated agent predictions carry the run's function calls, tool errors and turns; Rust eval fixtures run the agent (2f4b) ([#749](https://github.com/ax-llm/ax/issues/749)) ([15030d7](https://github.com/ax-llm/ax/commit/15030d75894567084a2049e78f419860154398cf))
* **axir:** fail verify on relative roots and empty runs; render prompt JSON as TS does ([#723](https://github.com/ax-llm/ax/issues/723)) ([0f401c8](https://github.com/ax-llm/ax/commit/0f401c8c7976a5432e73af1343baa6b437564ad0))
* **axir:** field titles, ACE clock, agent playbook binding, miner prompts and flat tool calls match TypeScript (2f2) ([#735](https://github.com/ax-llm/ax/issues/735)) ([ad131d5](https://github.com/ax-llm/ax/commit/ad131d58820184d78bde3fd77b79686b5fc47c50))
* **axir:** flow steps without reads or writes plan from their program's signature ([#751](https://github.com/ax-llm/ax/issues/751)) ([7c396c2](https://github.com/ax-llm/ax/commit/7c396c268f37df492723529207082f9a3c6e6a51))
* **axir:** Go and Rust keep a surrogate pair a provider splits across stream events ([#760](https://github.com/ax-llm/ax/issues/760)) ([82e23ef](https://github.com/ax-llm/ax/commit/82e23ef667483798e356e760b2b3f063ee889b67))
* **axir:** json.stringify and the JSON writers match TS's JSON.stringify in every port (own-key order, null as null) ([#759](https://github.com/ax-llm/ax/issues/759)) ([002911e](https://github.com/ax-llm/ax/commit/002911ef3c1821d15ce4f7b0aff32131eaa52e12)), closes [#764](https://github.com/ax-llm/ax/issues/764)
* **axir:** keep credentials out of provider errors in the ports; honor includeRequestBodyInErrors ([#742](https://github.com/ax-llm/ax/issues/742)) ([ec97376](https://github.com/ax-llm/ax/commit/ec97376d15248953888877aa0003ac0f82aaa958))
* **axir:** keep Go's key-order lists out of outputs and prompts; stop echoing Python ai() configs ([#719](https://github.com/ax-llm/ax/issues/719)) ([9171ae0](https://github.com/ax-llm/ax/commit/9171ae0bb3161168920bed7bb3b3b0e38b14a057))
* **axir:** MCP tool task handling in the ports: outcome call, expose, task-ID listen filters ([#757](https://github.com/ax-llm/ax/issues/757)) ([c14f3d8](https://github.com/ax-llm/ax/commit/c14f3d834656e966a2cc100e8ae9be53ebfa3ec0))
* **axir:** playbook evolve replays run on the runtime passed to evolve; examples stop when a replay fails ([#755](https://github.com/ax-llm/ax/issues/755)) ([f32c50c](https://github.com/ax-llm/ax/commit/f32c50cbcfe7a5fa537aebeea03f73966f5fa2a4)), closes [#750](https://github.com/ax-llm/ax/issues/750)
* **axir:** ports' playbook reflector and curator get TypeScript's inputs ([#727](https://github.com/ax-llm/ax/issues/727)) ([22958b8](https://github.com/ax-llm/ax/commit/22958b8ff495055b60788e2e59559c8d05346588))
* **axir:** provider errors, part 2: Core-owned error request view, TS body out of serialization, Go/C++ url and body ([#747](https://github.com/ax-llm/ax/issues/747)) ([0a2c467](https://github.com/ax-llm/ax/commit/0a2c467d45cbf24fa9a76a40b5cd4d41e3a9e346))
* **axir:** real HTTP timeouts and connection failures raise TypeScript's typed errors in every port ([#767](https://github.com/ax-llm/ax/issues/767)) ([5c4fe20](https://github.com/ax-llm/ax/commit/5c4fe2040da83ec35a09ae62b94a7b49df87bf91)), closes [703/#707](https://github.com/703/ax/issues/707)
* **axir:** the AxGen structured-output contract goes in the system prompt in the ports; requiresStructuredOutput selects by mode (2h) ([#748](https://github.com/ax-llm/ax/issues/748)) ([d691dd6](https://github.com/ax-llm/ax/commit/d691dd63fb7f6ec665309a3c354322e6320f229d))
* **axir:** TS playbook seed shape, miner user message, tool-field titles and string format in the ports (2f3) ([#739](https://github.com/ax-llm/ax/issues/739)) ([06404e0](https://github.com/ax-llm/ax/commit/06404e07963013d00a2603df6b59f3e4d6a7efdf))
* **axir:** TypeScript's structured-output validation messages in the ports ([#768](https://github.com/ax-llm/ax/issues/768)) ([1c83032](https://github.com/ax-llm/ax/commit/1c83032daba575846bae2d85eb88e74a4605b6ed))
* **axir:** UTF-16 string lengths and re-parse cadence, JavaScript trim, and TypeScript's retry messages in the ports (2e2) ([#758](https://github.com/ax-llm/ax/issues/758)) ([3b03f7c](https://github.com/ax-llm/ax/commit/3b03f7c109dbc9faab10c975d792ccae21233ec6))
* **axir:** write numbers as JavaScript does in prompts and wire JSON in every port ([#728](https://github.com/ax-llm/ax/issues/728)) ([b45ee9c](https://github.com/ax-llm/ax/commit/b45ee9cfbcc88a37f31002680c5202cc107c321c))
* drop the Gemini __axOutput workaround and return thought on every rung in all languages ([#717](https://github.com/ax-llm/ax/issues/717)) ([d38c258](https://github.com/ax-llm/ax/commit/d38c258fa822e37a13f50b0ad3afa682ebf6b11b)), closes [#686](https://github.com/ax-llm/ax/issues/686) [#697](https://github.com/ax-llm/ax/issues/697)
* **dsp,axir:** mid-stream processor feedback continues the step, feedback is a text part, and streamed deltas never split a surrogate pair (2e) ([#752](https://github.com/ax-llm/ax/issues/752)) ([446ed7e](https://github.com/ax-llm/ax/commit/446ed7e2497f573ad8e7fc54dcf430ca87f66073))
* **dsp:** AxGen constructor options are defaults for every forward; modelConfig merges key by key ([#731](https://github.com/ax-llm/ax/issues/731)) ([ef9876d](https://github.com/ax-llm/ax/commit/ef9876dc6e41e98390f9aef05fc61b805fba0d72))
* **dsp:** stream a chat session's response like a plain stream ([#762](https://github.com/ax-llm/ax/issues/762)) ([d325cfc](https://github.com/ax-llm/ax/commit/d325cfc747f0002ff97d8c8cf4c321b4fc621dd1))
* **examples:** flow examples return real state keys and assert their outputs ([#753](https://github.com/ax-llm/ax/issues/753)) ([0728027](https://github.com/ax-llm/ax/commit/0728027689965bf4ba0f49556dc6c93650f043ff))
* **examples:** the data-analyst examples wire their warehouse tools as the TS twin does ([#765](https://github.com/ax-llm/ax/issues/765)) ([08b2ab2](https://github.com/ax-llm/ax/commit/08b2ab2fc5b1938003221011e95b4cd852637e17))
* **flow:** a parallel group merges each step's changes, in TS and all five ports ([#756](https://github.com/ax-llm/ax/issues/756)) ([58123b3](https://github.com/ax-llm/ax/commit/58123b3867e8d4d3835b9a555984f5c41704120d))
* **util:** createHash('sha256') computes real SHA-256 (cache-key collisions) ([#726](https://github.com/ax-llm/ax/issues/726)) ([3f64c66](https://github.com/ax-llm/ax/commit/3f64c663fb11ccde81009af661e1e6937d11672c))

## [24.0.24](https://github.com/ax-llm/ax/compare/24.0.23...24.0.24) (2026-09-27)

### Features

* **axir:** AxAgent streamingForward in all five ports; streamingForward reports per-stage run-control paths (3a) ([#738](https://github.com/ax-llm/ax/issues/738)) ([b74e75f](https://github.com/ax-llm/ax/commit/b74e75f7174edbe7dd49554b49c20d0c7cde56d8)), closes [#737](https://github.com/ax-llm/ax/issues/737)
* **axir:** AxFlow cachingFunction in all five ports; a flow cache hit records no span; TS keys a node-less flow the same on every call (2d2) ([#740](https://github.com/ax-llm/ax/issues/740)) ([1a0abc8](https://github.com/ax-llm/ax/commit/1a0abc8e901ddb47219cfd7210fdc8dc3c3ae119))
* **axir:** AxGen audio outputs render through speak() behind renderAudio in all five ports ([#736](https://github.com/ax-llm/ax/issues/736)) ([d023f67](https://github.com/ax-llm/ax/commit/d023f6756754927bbdeda17825b5b691b8a315fc))
* **axir:** media inputs, speak() and agent audio outputs match TypeScript in all five ports; TS image detail, file filename, pcm and input_audio fixes (5b) ([#743](https://github.com/ax-llm/ax/issues/743)) ([4e8772b](https://github.com/ax-llm/ax/commit/4e8772b23d9c8b29dc34c6b5fb4932c82ff3aa84))
* **axir:** opt-in TypeScript date parsing (parseDates) in the ports; time-zone abbreviations at literal offsets ([#734](https://github.com/ax-llm/ax/issues/734)) ([9de72ce](https://github.com/ax-llm/ax/commit/9de72cef37a7503777968051a6d9750ae45b02d5))
* **axir:** public streaming and field-processor APIs for Java, C++ and Rust; early stop reports aborted ([#730](https://github.com/ax-llm/ax/issues/730)) ([a88d66f](https://github.com/ax-llm/ax/commit/a88d66ffa9e2ff01cfab4530a32b889d588e67e7)), closes [#729](https://github.com/ax-llm/ax/issues/729)
* **axir:** TypeScript AxGen streaming deltas in all five ports ([#724](https://github.com/ax-llm/ax/issues/724)) ([737f263](https://github.com/ax-llm/ax/commit/737f263c6b72edd66b19e73694fad66c48f45a52))
* **axir:** TypeScript's AxGen cachingFunction in all five ports; a cache hit records no span (2d) ([#733](https://github.com/ax-llm/ax/issues/733)) ([da28673](https://github.com/ax-llm/ax/commit/da28673f86fca97bbd69a2315d7d0d5479f7b9dd))
* **rust:** name the agent playbook student; stream_http_roundtrip checks order, not timing (2f4a) ([#745](https://github.com/ax-llm/ax/issues/745)) ([36219ec](https://github.com/ax-llm/ax/commit/36219ec0ed3b4deb23a858ad60f20b762ccf9ca6))

### Bug Fixes

* **ai,axir:** Anthropic and Gemini sampling follow the probed APIs, temperature 1 where it is the only value, warn instead of dropping silently (6b) ([#750](https://github.com/ax-llm/ax/issues/750)) ([dbb2903](https://github.com/ax-llm/ax/commit/dbb2903f38124f9d57895b861652b67326cff6db)), closes [#738](https://github.com/ax-llm/ax/issues/738) [735/#739](https://github.com/735/ax/issues/739)
* **ai,axir:** one JS text spec for string.format/str; chat messages and nameless calls fail as in TS (2f5) ([#754](https://github.com/ax-llm/ax/issues/754)) ([7d36daf](https://github.com/ax-llm/ax/commit/7d36daf9275a71493fc6081389e825470870d398))
* **ai,axir:** per-call timeoutMs, per-call Vertex beta and Responses prompt_cache_key in the ports; TS keeps the service cache key on GPT-6 (audit follow-ups) ([#761](https://github.com/ax-llm/ax/issues/761)) ([ccee3bd](https://github.com/ax-llm/ax/commit/ccee3bda236e6ee3a0295db26dec084dc0b4e2fd))
* **ai,axir:** send explicit sampling values the model accepts, warn when dropping; keep credentials with their provider (6) ([#741](https://github.com/ax-llm/ax/issues/741)) ([6a81fa0](https://github.com/ax-llm/ax/commit/6a81fa0f1280b15b8732ec19ae163b93e35529fd))
* **ai:** keep the deprecated responseFormatWithFunctions flag source-compatible ([#721](https://github.com/ax-llm/ax/issues/721)) ([b837d2f](https://github.com/ax-llm/ax/commit/b837d2fa6672d9b92cceb546f3612dcf1fbe7b98)), closes [#717](https://github.com/ax-llm/ax/issues/717)
* **ai:** sort context-cache stableStringify keys by code point ([#764](https://github.com/ax-llm/ax/issues/764)) ([730ca7b](https://github.com/ax-llm/ax/commit/730ca7b3f4eb0908928c248fde915dc37835fa00))
* AxGen failure messages, validation, strictMode and functionCot parity (TypeScript fixes, ports follow) ([#729](https://github.com/ax-llm/ax/issues/729)) ([cf4d697](https://github.com/ax-llm/ax/commit/cf4d6979b215a9481f6ca389a7a2b943057899b3))
* AxGen stream and non-stream parity (TypeScript fixes, ports follow) ([#725](https://github.com/ax-llm/ax/issues/725)) ([167d58d](https://github.com/ax-llm/ax/commit/167d58d44dbacb6cf29d34103fc1da21911ebf92))
* **axgen:** let a later step replace earlier output and keep delta versions monotonic ([#720](https://github.com/ax-llm/ax/issues/720)) ([e803438](https://github.com/ax-llm/ax/commit/e803438d334604eaabc13efca9de13e12d4699c1))
* **axir:** a native chat session per AxGen request, and streaming deltas under sessions, in the ports (3b-2) ([#769](https://github.com/ax-llm/ax/issues/769)) ([eb76af7](https://github.com/ax-llm/ax/commit/eb76af7c3b3545211ccbcd96ab49dafa7276804a))
* **axir:** a pending run control update continues the AxGen step loop in the ports (2g) ([#737](https://github.com/ax-llm/ax/issues/737)) ([b76af5f](https://github.com/ax-llm/ax/commit/b76af5f48b09367f0a88d66343a6529fa20671e5))
* **axir:** ACE teacher prompts, required inputs, Rust titles and the Rust agent playbook seed match TypeScript ([#732](https://github.com/ax-llm/ax/issues/732)) ([b959f84](https://github.com/ax-llm/ax/commit/b959f844443e1351ec40ff1caf06dabc13bc3e5d))
* **axir:** an agent's stages follow each run's runtime (constructor, else forward call) ([#746](https://github.com/ax-llm/ax/issues/746)) ([bc8d9d0](https://github.com/ax-llm/ax/commit/bc8d9d0dc0e28e56c18070148115035d56c50b0a))
* **axir:** AxGen constructor run and service options apply to every forward in TS and all five ports; Rust AxGen::with_control (audit) ([#744](https://github.com/ax-llm/ax/issues/744)) ([98e5718](https://github.com/ax-llm/ax/commit/98e57186ab3012f6beef14b4a77767b01b447ee4))
* **axir:** embed gemini-embedding-2 on Vertex through global :embedContent ([#718](https://github.com/ax-llm/ax/issues/718)) ([3cf10a6](https://github.com/ax-llm/ax/commit/3cf10a6e022146b06dda420f5b2bd9227e1ad20f))
* **axir:** escape control characters in Go, C++ and Java wire JSON ([#722](https://github.com/ax-llm/ax/issues/722)) ([b4934a3](https://github.com/ax-llm/ax/commit/b4934a3b755f9ed7d10dfd66fb1e69cdac8046f6))
* **axir:** evaluated agent predictions carry the run's function calls, tool errors and turns; Rust eval fixtures run the agent (2f4b) ([#749](https://github.com/ax-llm/ax/issues/749)) ([15030d7](https://github.com/ax-llm/ax/commit/15030d75894567084a2049e78f419860154398cf))
* **axir:** fail verify on relative roots and empty runs; render prompt JSON as TS does ([#723](https://github.com/ax-llm/ax/issues/723)) ([0f401c8](https://github.com/ax-llm/ax/commit/0f401c8c7976a5432e73af1343baa6b437564ad0))
* **axir:** field titles, ACE clock, agent playbook binding, miner prompts and flat tool calls match TypeScript (2f2) ([#735](https://github.com/ax-llm/ax/issues/735)) ([ad131d5](https://github.com/ax-llm/ax/commit/ad131d58820184d78bde3fd77b79686b5fc47c50))
* **axir:** flow steps without reads or writes plan from their program's signature ([#751](https://github.com/ax-llm/ax/issues/751)) ([7c396c2](https://github.com/ax-llm/ax/commit/7c396c268f37df492723529207082f9a3c6e6a51))
* **axir:** Go and Rust keep a surrogate pair a provider splits across stream events ([#760](https://github.com/ax-llm/ax/issues/760)) ([82e23ef](https://github.com/ax-llm/ax/commit/82e23ef667483798e356e760b2b3f063ee889b67))
* **axir:** json.stringify and the JSON writers match TS's JSON.stringify in every port (own-key order, null as null) ([#759](https://github.com/ax-llm/ax/issues/759)) ([002911e](https://github.com/ax-llm/ax/commit/002911ef3c1821d15ce4f7b0aff32131eaa52e12)), closes [#764](https://github.com/ax-llm/ax/issues/764)
* **axir:** keep credentials out of provider errors in the ports; honor includeRequestBodyInErrors ([#742](https://github.com/ax-llm/ax/issues/742)) ([ec97376](https://github.com/ax-llm/ax/commit/ec97376d15248953888877aa0003ac0f82aaa958))
* **axir:** keep Go's key-order lists out of outputs and prompts; stop echoing Python ai() configs ([#719](https://github.com/ax-llm/ax/issues/719)) ([9171ae0](https://github.com/ax-llm/ax/commit/9171ae0bb3161168920bed7bb3b3b0e38b14a057))
* **axir:** MCP tool task handling in the ports: outcome call, expose, task-ID listen filters ([#757](https://github.com/ax-llm/ax/issues/757)) ([c14f3d8](https://github.com/ax-llm/ax/commit/c14f3d834656e966a2cc100e8ae9be53ebfa3ec0))
* **axir:** playbook evolve replays run on the runtime passed to evolve; examples stop when a replay fails ([#755](https://github.com/ax-llm/ax/issues/755)) ([f32c50c](https://github.com/ax-llm/ax/commit/f32c50cbcfe7a5fa537aebeea03f73966f5fa2a4)), closes [#750](https://github.com/ax-llm/ax/issues/750)
* **axir:** ports' playbook reflector and curator get TypeScript's inputs ([#727](https://github.com/ax-llm/ax/issues/727)) ([22958b8](https://github.com/ax-llm/ax/commit/22958b8ff495055b60788e2e59559c8d05346588))
* **axir:** provider errors, part 2: Core-owned error request view, TS body out of serialization, Go/C++ url and body ([#747](https://github.com/ax-llm/ax/issues/747)) ([0a2c467](https://github.com/ax-llm/ax/commit/0a2c467d45cbf24fa9a76a40b5cd4d41e3a9e346))
* **axir:** real HTTP timeouts and connection failures raise TypeScript's typed errors in every port ([#767](https://github.com/ax-llm/ax/issues/767)) ([5c4fe20](https://github.com/ax-llm/ax/commit/5c4fe2040da83ec35a09ae62b94a7b49df87bf91))
* **axir:** the AxGen structured-output contract goes in the system prompt in the ports; requiresStructuredOutput selects by mode (2h) ([#748](https://github.com/ax-llm/ax/issues/748)) ([d691dd6](https://github.com/ax-llm/ax/commit/d691dd63fb7f6ec665309a3c354322e6320f229d))
* **axir:** TS playbook seed shape, miner user message, tool-field titles and string format in the ports (2f3) ([#739](https://github.com/ax-llm/ax/issues/739)) ([06404e0](https://github.com/ax-llm/ax/commit/06404e07963013d00a2603df6b59f3e4d6a7efdf))
* **axir:** TypeScript's structured-output validation messages in the ports ([#768](https://github.com/ax-llm/ax/issues/768)) ([1c83032](https://github.com/ax-llm/ax/commit/1c83032daba575846bae2d85eb88e74a4605b6ed))
* **axir:** UTF-16 string lengths and re-parse cadence, JavaScript trim, and TypeScript's retry messages in the ports (2e2) ([#758](https://github.com/ax-llm/ax/issues/758)) ([3b03f7c](https://github.com/ax-llm/ax/commit/3b03f7c109dbc9faab10c975d792ccae21233ec6))
* **axir:** write numbers as JavaScript does in prompts and wire JSON in every port ([#728](https://github.com/ax-llm/ax/issues/728)) ([b45ee9c](https://github.com/ax-llm/ax/commit/b45ee9cfbcc88a37f31002680c5202cc107c321c))
* drop the Gemini __axOutput workaround and return thought on every rung in all languages ([#717](https://github.com/ax-llm/ax/issues/717)) ([d38c258](https://github.com/ax-llm/ax/commit/d38c258fa822e37a13f50b0ad3afa682ebf6b11b)), closes [#686](https://github.com/ax-llm/ax/issues/686) [#697](https://github.com/ax-llm/ax/issues/697)
* **dsp,axir:** mid-stream processor feedback continues the step, feedback is a text part, and streamed deltas never split a surrogate pair (2e) ([#752](https://github.com/ax-llm/ax/issues/752)) ([446ed7e](https://github.com/ax-llm/ax/commit/446ed7e2497f573ad8e7fc54dcf430ca87f66073))
* **dsp:** AxGen constructor options are defaults for every forward; modelConfig merges key by key ([#731](https://github.com/ax-llm/ax/issues/731)) ([ef9876d](https://github.com/ax-llm/ax/commit/ef9876dc6e41e98390f9aef05fc61b805fba0d72))
* **dsp:** stream a chat session's response like a plain stream ([#762](https://github.com/ax-llm/ax/issues/762)) ([d325cfc](https://github.com/ax-llm/ax/commit/d325cfc747f0002ff97d8c8cf4c321b4fc621dd1))
* **examples:** flow examples return real state keys and assert their outputs ([#753](https://github.com/ax-llm/ax/issues/753)) ([0728027](https://github.com/ax-llm/ax/commit/0728027689965bf4ba0f49556dc6c93650f043ff))
* **examples:** the data-analyst examples wire their warehouse tools as the TS twin does ([#765](https://github.com/ax-llm/ax/issues/765)) ([08b2ab2](https://github.com/ax-llm/ax/commit/08b2ab2fc5b1938003221011e95b4cd852637e17))
* **flow:** a parallel group merges each step's changes, in TS and all five ports ([#756](https://github.com/ax-llm/ax/issues/756)) ([58123b3](https://github.com/ax-llm/ax/commit/58123b3867e8d4d3835b9a555984f5c41704120d))
* **util:** createHash('sha256') computes real SHA-256 (cache-key collisions) ([#726](https://github.com/ax-llm/ax/issues/726)) ([3f64c66](https://github.com/ax-llm/ax/commit/3f64c663fb11ccde81009af661e1e6937d11672c))

## [24.0.23](https://github.com/ax-llm/ax/compare/24.0.22...24.0.23) (2026-09-25)

### Bug Fixes

* **gemini:** embed gemini-embedding-2 on Vertex through global :embedContent ([#715](https://github.com/ax-llm/ax/issues/715)) ([193f2ba](https://github.com/ax-llm/ax/commit/193f2ba165a758d84dfb49b2a10b7ba5cbe7fbbc))

## [24.0.22](https://github.com/ax-llm/ax/compare/24.0.21...24.0.22) (2026-09-25)

### Features

* **ai:** add Sept-2026 OpenAI, Anthropic and Gemini models; fix broken defaults ([#670](https://github.com/ax-llm/ax/issues/670)) ([77652db](https://github.com/ax-llm/ax/commit/77652db26a29f9be2da973eaedf9d293aea4eddc))
* **axir:** add python-parity RuntimeEnvelope constructors to the Rust port ([#682](https://github.com/ax-llm/ax/issues/682)) ([3e2e407](https://github.com/ax-llm/ax/commit/3e2e407c66d22cb19ec0b080c4644fcfa7f0a3b6))
* **axir:** port the expensive-model gate and teacherOptions to all five ports ([#702](https://github.com/ax-llm/ax/issues/702)) ([19d6384](https://github.com/ax-llm/ax/commit/19d63844ec849b5cc69a0ba6540d04aad274dba7))
* **bedrock:** add Claude Opus 5.5 (structured output without forced tool_choice) ([#668](https://github.com/ax-llm/ax/issues/668)) ([fc288a2](https://github.com/ax-llm/ax/commit/fc288a25c02dc1bef122f9f6e6915a7281a9752d))
* **bedrock:** add OpenAI GPT-6 Sol, Luna, and Astra to AxAIBedrock ([#676](https://github.com/ax-llm/ax/issues/676)) ([8aaa662](https://github.com/ax-llm/ax/commit/8aaa662f842261d76c3c40477d3a3a9379e32e62))

### Bug Fixes

* **agent:** tag runtime-reported JS errors as error turns ([#674](https://github.com/ax-llm/ax/issues/674)) ([bf2aa72](https://github.com/ax-llm/ax/commit/bf2aa7213f7e6bda5eebe643b444cebcf85751aa))
* **ai:** read Gemini Live's binary WebSocket frames ([#692](https://github.com/ax-llm/ax/issues/692)) ([de461b2](https://github.com/ax-llm/ax/commit/de461b288a5495445672b47b1ac05daa11ead2c1))
* **axir:** align the AxGen validation budget with TypeScript maxRetries ([#706](https://github.com/ax-llm/ax/issues/706)) ([54cb407](https://github.com/ax-llm/ax/commit/54cb4074079188e739242edabcfff272708d3adc))
* **axir:** cap AxGen tool steps and use the text contract beside tools ([#684](https://github.com/ax-llm/ax/issues/684)) ([0b5d390](https://github.com/ax-llm/ax/commit/0b5d3908c500d04ae438b256cd4f484e1df84007))
* **axir:** check expected_request_contains in Go forward runner ([#695](https://github.com/ax-llm/ax/issues/695)) ([32cc7d2](https://github.com/ax-llm/ax/commit/32cc7d2126ac1cac320497ebb2bdfcb3be8583c6))
* **axir:** enforce chat-prompt, trace and function-trace checks in Go forward runner ([#698](https://github.com/ax-llm/ax/issues/698)) ([df82ec9](https://github.com/ax-llm/ax/commit/df82ec98ef14036a16de77e66ff3063b24f031e1))
* **axir:** keep quoted strings starting with @ or % distinct from refs ([#712](https://github.com/ax-llm/ax/issues/712)) ([325548a](https://github.com/ax-llm/ax/commit/325548aab649c117673670a033bb285c5f21c90f))
* **axir:** keep the __axOutput call on AxGen structured-output retries ([#713](https://github.com/ax-llm/ax/issues/713)) ([5fde198](https://github.com/ax-llm/ax/commit/5fde19882eac04ee3375af544042abc8c881adb9))
* **axir:** nest AxGen infrastructure retries around the validation loop ([#707](https://github.com/ax-llm/ax/issues/707)) ([4f56e6e](https://github.com/ax-llm/ax/commit/4f56e6ef96afbb597c8f469a07b42c80e57968a5))
* **axir:** port first-step-only functionCall, the Gemini output rung and the simple-signature text contract ([#701](https://github.com/ax-llm/ax/issues/701)) ([78de31b](https://github.com/ax-llm/ax/commit/78de31b0b5b2b67a897fbfaafdaf1bff6c810800)), closes [#684](https://github.com/ax-llm/ax/issues/684) [#686](https://github.com/ax-llm/ax/issues/686) [#697](https://github.com/ax-llm/ax/issues/697) [#684](https://github.com/ax-llm/ax/issues/684)
* **axir:** port Gemini Live turn continuation and raw-PCM speak parameters ([#700](https://github.com/ax-llm/ax/issues/700)) ([9b967c7](https://github.com/ax-llm/ax/commit/9b967c7de2b9a8b4b3afffc4cfb56f47fecd0d43))
* **axir:** port TypeScript AxGen retry classification to the ports ([#703](https://github.com/ax-llm/ax/issues/703)) ([5debd12](https://github.com/ax-llm/ax/commit/5debd12d19b90be27bd2035a9f131295a2cb36a9))
* **axir:** resolve model keys on single AI clients in the ports ([#704](https://github.com/ax-llm/ax/issues/704)) ([7070756](https://github.com/ax-llm/ax/commit/70707564fe473dfff0a7a0e9f76ed19a638886d3))
* **axir:** send the Gemini embedding task type under each API's own key ([#710](https://github.com/ax-llm/ax/issues/710)) ([e85a650](https://github.com/ax-llm/ax/commit/e85a650dd588983b7874f13e811d33436e10fc3f))
* **axir:** stop Rust RuntimeEnvelope::final_payload double-wrapping ([#688](https://github.com/ax-llm/ax/issues/688)) ([74928f5](https://github.com/ax-llm/ax/commit/74928f5ac28b00197ce7ad240a8befb4123269e0))
* **axir:** stop the C++ axevent lifecycle fixture from hanging CI ([#696](https://github.com/ax-llm/ax/issues/696)) ([875c69e](https://github.com/ax-llm/ax/commit/875c69e0842f472d866536d94768d81f636319d9))
* **axir:** surface message-less AxGen assertion failures without retrying ([#711](https://github.com/ax-llm/ax/issues/711)) ([48100c5](https://github.com/ax-llm/ax/commit/48100c563798830887a043c04b679410c2903f75))
* **axir:** tag Rust RuntimeEnvelope::timeout as an error envelope ([#680](https://github.com/ax-llm/ax/issues/680)) ([f9c22e4](https://github.com/ax-llm/ax/commit/f9c22e4f9e635170d1f720161da45336c5a289ac))
* **dsp,agent:** let optimizer and playbook teacher calls use expensive models (re-land [#671](https://github.com/ax-llm/ax/issues/671) + [#672](https://github.com/ax-llm/ax/issues/672)) ([#694](https://github.com/ax-llm/ax/issues/694)) ([ce766d3](https://github.com/ax-llm/ax/commit/ce766d3dd36225cdd52bd918727bd4cd1128cfbe))
* **dsp:** answer a forced functionCall through __axOutput on Gemini ([#697](https://github.com/ax-llm/ax/issues/697)) ([5477658](https://github.com/ax-llm/ax/commit/5477658b88ea4ee839b78c37a3c930bfbfa5a2b2)), closes [#686](https://github.com/ax-llm/ax/issues/686) [#691](https://github.com/ax-llm/ax/issues/691)
* **dsp:** answer through __axOutput beside Gemini tools instead of JSON mode ([#686](https://github.com/ax-llm/ax/issues/686)) ([f2aa1f6](https://github.com/ax-llm/ax/commit/f2aa1f64afb89a9a5105d5921a6c023cb6f3ed07))
* **dsp:** force a named functionCall on the first AxGen step only ([#691](https://github.com/ax-llm/ax/issues/691)) ([62536e4](https://github.com/ax-llm/ax/commit/62536e4190c27756076b5de875764fe053dcc609)), closes [#684](https://github.com/ax-llm/ax/issues/684) [#686](https://github.com/ax-llm/ax/issues/686)
* **dsp:** forward useExpensiveModel from AxGen to ai.chat ([#669](https://github.com/ax-llm/ax/issues/669)) ([393e256](https://github.com/ax-llm/ax/commit/393e2568662f67cde9b4c5d474bf4a1c22b8c55c))
* **gemini:** send the Vertex embedding task type as task_type ([#708](https://github.com/ax-llm/ax/issues/708)) ([daa2b38](https://github.com/ax-llm/ax/commit/daa2b38ad435333f5fb7dd392a319bda41a6dbf9))
* **gemini:** send tool schemas as parametersJsonSchema and round-trip thought signatures in ports ([#690](https://github.com/ax-llm/ax/issues/690)) ([676fc82](https://github.com/ax-llm/ax/commit/676fc8249bd50eca41c3f6cb74b48190c7e55127))
* **mcp:** accept JSON-RPC in binary WebSocket frames ([#673](https://github.com/ax-llm/ax/issues/673)) ([ad09ce0](https://github.com/ax-llm/ax/commit/ad09ce0b8df9c43e99eb6ecda7a773f9606bb737))
* **openai:** pass apiURL through in AxAIOpenAIResponses ([#678](https://github.com/ax-llm/ax/issues/678)) ([ab5f720](https://github.com/ax-llm/ax/commit/ab5f72075aca7079259771c2e1d404d2d81438d5))
* **openai:** recognize Amazon Bedrock's OpenAI model IDs ([#683](https://github.com/ax-llm/ax/issues/683)) ([33cd535](https://github.com/ax-llm/ax/commit/33cd5357da3b1b6162f00600297aba3f17df2549))

## [24.0.21](https://github.com/ax-llm/ax/compare/24.0.20...24.0.21) (2026-09-22)

### Bug Fixes

* **typesafe:** accept rounded probability tolerance boundaries ([#665](https://github.com/ax-llm/ax/issues/665)) ([5647a96](https://github.com/ax-llm/ax/commit/5647a96c5dcfba38abdef355ff485d6f440e8fac))

## [24.0.20](https://github.com/ax-llm/ax/compare/24.0.19...24.0.20) (2026-09-18)

### Features

* **axir:** add Typesafe parity and complete MCP WebSocket support ([#663](https://github.com/ax-llm/ax/issues/663)) ([a95d736](https://github.com/ax-llm/ax/commit/a95d73643ba20ed2e9657b7d4276655670689176))

## [24.0.19](https://github.com/ax-llm/ax/compare/24.0.18...24.0.19) (2026-09-17)

### Features

* **typesafe:** support Jev decisions, native scoring, and value descriptions ([#661](https://github.com/ax-llm/ax/issues/661)) ([e58a9ed](https://github.com/ax-llm/ax/commit/e58a9ed7e7f2c5415327586b31d35c72135ecb8a))

### Bug Fixes

* **mcp:** clean pending WebSocket requests ([#654](https://github.com/ax-llm/ax/issues/654)) ([259bccf](https://github.com/ax-llm/ax/commit/259bccfd8f681969a3d134ea4f5920757f22278f))

## [24.0.18](https://github.com/ax-llm/ax/compare/24.0.17...24.0.18) (2026-09-09)

### Features

* add Astra sessions and begin AxIR parity ([#651](https://github.com/ax-llm/ax/issues/651)) ([48eec33](https://github.com/ax-llm/ax/commit/48eec33e09d19704209f4de2c0aa387033e37c0a))
* **ai:** add Gemini 3.8 Flash and preserve tool-call IDs ([#650](https://github.com/ax-llm/ax/issues/650)) ([5f0e470](https://github.com/ax-llm/ax/commit/5f0e470b6cab98304e445c7568a8891ebb97e8ac))
* **ai:** add Meta Muse support through existing Ax APIs ([#649](https://github.com/ax-llm/ax/issues/649)) ([3e5fd36](https://github.com/ax-llm/ax/commit/3e5fd36537e9049c18c0920845ba96db4c74bba1))
* extend AxIR Astra sessions and concurrent flows ([#653](https://github.com/ax-llm/ax/issues/653)) ([0a943e2](https://github.com/ax-llm/ax/commit/0a943e28cb7aa43b7cf7f0c3c8109ad290357d2f))
* preserve native files through AxIR provider routing ([#652](https://github.com/ax-llm/ax/issues/652)) ([4590b14](https://github.com/ax-llm/ax/commit/4590b147b84a6c43ae3e01371cbb65648630edec))

### Bug Fixes

* **apicall:** remove user abort listener on all non-abort exit paths ([#645](https://github.com/ax-llm/ax/issues/645)) ([2034b04](https://github.com/ax-llm/ax/commit/2034b04f688bcfe64ffd8f728a4efccaa8045aff)), closes [#632](https://github.com/ax-llm/ax/issues/632)
* complete Astra session parity across generated languages ([#657](https://github.com/ax-llm/ax/issues/657)) ([5ef03af](https://github.com/ax-llm/ax/commit/5ef03af8658c5aafc9122208412e4e93bbe7cac0))
* **event:** clear timer and remove abort listener on normal sleep path ([#647](https://github.com/ax-llm/ax/issues/647)) ([039f1d7](https://github.com/ax-llm/ax/commit/039f1d7e36fc0dd05817d340350264376dd98e75))
* preserve MCP contexts through child agents across languages ([#655](https://github.com/ax-llm/ax/issues/655)) ([27b8e31](https://github.com/ax-llm/ax/commit/27b8e3149c41edee0ff14a4f563cba7a28d409d5))
* propagate MCP invocation cancellation across generated runtimes ([#656](https://github.com/ax-llm/ax/issues/656)) ([db7ce0c](https://github.com/ax-llm/ax/commit/db7ce0cbab8e29fbcc4872da0fc06dcf4c48bf7c))
* **security:** redact sensitive headers in verbose API request logs ([#646](https://github.com/ax-llm/ax/issues/646)) ([b2d974b](https://github.com/ax-llm/ax/commit/b2d974b86fc4282f0da0165ec0421e1db469e7e4))

## [24.0.18](https://github.com/ax-llm/ax/compare/24.0.16...24.0.17) (2026-09-09)

### Features

* add Astra sessions and begin AxIR parity ([#651](https://github.com/ax-llm/ax/issues/651)) ([48eec33](https://github.com/ax-llm/ax/commit/48eec33e09d19704209f4de2c0aa387033e37c0a))
* **ai:** add Gemini 3.8 Flash and preserve tool-call IDs ([#650](https://github.com/ax-llm/ax/issues/650)) ([5f0e470](https://github.com/ax-llm/ax/commit/5f0e470b6cab98304e445c7568a8891ebb97e8ac))
* **ai:** add Meta Muse support through existing Ax APIs ([#649](https://github.com/ax-llm/ax/issues/649)) ([3e5fd36](https://github.com/ax-llm/ax/commit/3e5fd36537e9049c18c0920845ba96db4c74bba1))
* extend AxIR Astra sessions and concurrent flows ([#653](https://github.com/ax-llm/ax/issues/653)) ([0a943e2](https://github.com/ax-llm/ax/commit/0a943e28cb7aa43b7cf7f0c3c8109ad290357d2f))
* preserve native files through AxIR provider routing ([#652](https://github.com/ax-llm/ax/issues/652)) ([4590b14](https://github.com/ax-llm/ax/commit/4590b147b84a6c43ae3e01371cbb65648630edec))

### Bug Fixes

* **apicall:** remove user abort listener on all non-abort exit paths ([#645](https://github.com/ax-llm/ax/issues/645)) ([2034b04](https://github.com/ax-llm/ax/commit/2034b04f688bcfe64ffd8f728a4efccaa8045aff)), closes [#632](https://github.com/ax-llm/ax/issues/632)
* complete Astra session parity across generated languages ([#657](https://github.com/ax-llm/ax/issues/657)) ([5ef03af](https://github.com/ax-llm/ax/commit/5ef03af8658c5aafc9122208412e4e93bbe7cac0))
* **event:** clear timer and remove abort listener on normal sleep path ([#647](https://github.com/ax-llm/ax/issues/647)) ([039f1d7](https://github.com/ax-llm/ax/commit/039f1d7e36fc0dd05817d340350264376dd98e75))
* preserve MCP contexts through child agents across languages ([#655](https://github.com/ax-llm/ax/issues/655)) ([27b8e31](https://github.com/ax-llm/ax/commit/27b8e3149c41edee0ff14a4f563cba7a28d409d5))
* propagate MCP invocation cancellation across generated runtimes ([#656](https://github.com/ax-llm/ax/issues/656)) ([db7ce0c](https://github.com/ax-llm/ax/commit/db7ce0cbab8e29fbcc4872da0fc06dcf4c48bf7c))
* **security:** redact sensitive headers in verbose API request logs ([#646](https://github.com/ax-llm/ax/issues/646)) ([b2d974b](https://github.com/ax-llm/ax/commit/b2d974b86fc4282f0da0165ec0421e1db469e7e4))

## [24.0.17](https://github.com/ax-llm/ax/compare/24.0.16...24.0.17) (2026-09-01)

### Features

* **bedrock:** add native Converse capabilities ([#642](https://github.com/ax-llm/ax/issues/642)) ([d480062](https://github.com/ax-llm/ax/commit/d480062291e677056615b2938f36bd20f9557784))

## [24.0.17](https://github.com/ax-llm/ax/compare/24.0.16...24.0.17) (2026-09-01)

### Features

* **bedrock:** add native Converse capabilities ([#642](https://github.com/ax-llm/ax/issues/642)) ([d480062](https://github.com/ax-llm/ax/commit/d480062291e677056615b2938f36bd20f9557784))
* **axir:** expose the model catalog across backend languages ([#643](https://github.com/ax-llm/ax/issues/643)) ([1c9877b](https://github.com/ax-llm/ax/commit/1c9877be0124e57f290be62a646a2a9eb80ea37c))

## [24.0.16](https://github.com/ax-llm/ax/compare/24.0.15...24.0.16) (2026-08-31)

### Features

* **ai:** expose catalog thinking and service tiers ([#639](https://github.com/ax-llm/ax/issues/639)) ([dec4f9e](https://github.com/ax-llm/ax/commit/dec4f9e8b1a81df0b7c1c69c313f0b03ad35b9fc))

## [24.0.15](https://github.com/ax-llm/ax/compare/24.0.13...24.0.14) (2026-08-30)

### Features

* **ai:** standardize portable service tiers ([#633](https://github.com/ax-llm/ax/issues/633)) ([776e838](https://github.com/ax-llm/ax/commit/776e838b74ae42de138f139e9fdef854d7811910))

### Bug Fixes

* **event:** remove abort listener on normal resolution in AxInMemoryEventStore.waitForWork ([#632](https://github.com/ax-llm/ax/issues/632)) ([2e265a6](https://github.com/ax-llm/ax/commit/2e265a62a61ac3826ba2119dec50a5019d626e76))
* **util:** prevent AxRateLimiterTokenUsage.acquire from hanging when a request exceeds maxTokens ([#631](https://github.com/ax-llm/ax/issues/631)) ([64d460f](https://github.com/ax-llm/ax/commit/64d460f7407378af02348d2fa6455f813cb5b5dc))

## [24.0.14](https://github.com/ax-llm/ax/compare/24.0.13...24.0.14) (2026-08-29)

### Bug Fixes

* **axir:** preserve thoughts in chat logs ([#629](https://github.com/ax-llm/ax/issues/629)) ([813b042](https://github.com/ax-llm/ax/commit/813b04206ab91e04d19535b06eaebe0d6674d356))

## [24.0.14](https://github.com/ax-llm/ax/compare/24.0.12...24.0.13) (2026-08-29)

### Bug Fixes

* **axir:** preserve thoughts in chat logs ([#629](https://github.com/ax-llm/ax/issues/629)) ([813b042](https://github.com/ax-llm/ax/commit/813b04206ab91e04d19535b06eaebe0d6674d356))

## [24.0.13](https://github.com/ax-llm/ax/compare/24.0.12...24.0.13) (2026-08-29)

### Features

* **axir:** add incremental provider streaming ([#627](https://github.com/ax-llm/ax/issues/627)) ([62c5225](https://github.com/ax-llm/ax/commit/62c5225221b4c4166e5ab1dea5cfe34357f8fbd9))

### Bug Fixes

* **axir:** map Responses forced tool choices ([#625](https://github.com/ax-llm/ax/issues/625)) ([b374339](https://github.com/ax-llm/ax/commit/b3743397fb668336944b15cf576e1540380dbb0b))
* **gemini:** route an effort level to thinkingLevel, not thinkingBudget ([#624](https://github.com/ax-llm/ax/issues/624)) ([d623f03](https://github.com/ax-llm/ax/commit/d623f03d7128024567e0c9bb741abcc4234e7085)), closes [#620](https://github.com/ax-llm/ax/issues/620)
* **util:** keep SSE events whole when \r\n is split across chunks ([#622](https://github.com/ax-llm/ax/issues/622)) ([6a55a46](https://github.com/ax-llm/ax/commit/6a55a46d0b2f960161d488df3562a6647b951971))
* **util:** parse SSE frames in the browser path the way the Node path does ([#623](https://github.com/ax-llm/ax/issues/623)) ([3b5cb86](https://github.com/ax-llm/ax/commit/3b5cb862c8664c999af6f9fdba2bf441027de056))
* **util:** share SSE parsing across runtimes ([#626](https://github.com/ax-llm/ax/issues/626)) ([2eb3353](https://github.com/ax-llm/ax/commit/2eb335322230bc3a33ccca9744d55719063c29df))

## [24.0.13](https://github.com/ax-llm/ax/compare/24.0.11...24.0.12) (2026-08-29)

### Features

* **axir:** add incremental provider streaming ([#627](https://github.com/ax-llm/ax/issues/627)) ([62c5225](https://github.com/ax-llm/ax/commit/62c5225221b4c4166e5ab1dea5cfe34357f8fbd9))

### Bug Fixes

* **axir:** map Responses forced tool choices ([#625](https://github.com/ax-llm/ax/issues/625)) ([b374339](https://github.com/ax-llm/ax/commit/b3743397fb668336944b15cf576e1540380dbb0b))
* **gemini:** route an effort level to thinkingLevel, not thinkingBudget ([#624](https://github.com/ax-llm/ax/issues/624)) ([d623f03](https://github.com/ax-llm/ax/commit/d623f03d7128024567e0c9bb741abcc4234e7085)), closes [#620](https://github.com/ax-llm/ax/issues/620)
* **util:** keep SSE events whole when \r\n is split across chunks ([#622](https://github.com/ax-llm/ax/issues/622)) ([6a55a46](https://github.com/ax-llm/ax/commit/6a55a46d0b2f960161d488df3562a6647b951971))
* **util:** parse SSE frames in the browser path the way the Node path does ([#623](https://github.com/ax-llm/ax/issues/623)) ([3b5cb86](https://github.com/ax-llm/ax/commit/3b5cb862c8664c999af6f9fdba2bf441027de056))
* **util:** share SSE parsing across runtimes ([#626](https://github.com/ax-llm/ax/issues/626)) ([2eb3353](https://github.com/ax-llm/ax/commit/2eb335322230bc3a33ccca9744d55719063c29df))

## [24.0.12](https://github.com/ax-llm/ax/compare/24.0.11...24.0.12) (2026-08-28)

### Bug Fixes

* **gemini:** send the thinking config the port never built ([#620](https://github.com/ax-llm/ax/issues/620)) ([08d396d](https://github.com/ax-llm/ax/commit/08d396d9d290122a35d75a976cfba79514b9b49e))
* **java:** allow slower Maven Central publishes ([#619](https://github.com/ax-llm/ax/issues/619)) ([671dceb](https://github.com/ax-llm/ax/commit/671dceb740bc9bf0bf55513b790fa48d93fe4a28))

## [24.0.12](https://github.com/ax-llm/ax/compare/24.0.10...24.0.11) (2026-08-28)

### Bug Fixes

* **gemini:** send the thinking config the port never built ([#620](https://github.com/ax-llm/ax/issues/620)) ([08d396d](https://github.com/ax-llm/ax/commit/08d396d9d290122a35d75a976cfba79514b9b49e))
* **java:** allow slower Maven Central publishes ([#619](https://github.com/ax-llm/ax/issues/619)) ([671dceb](https://github.com/ax-llm/ax/commit/671dceb740bc9bf0bf55513b790fa48d93fe4a28))

## [24.0.11](https://github.com/ax-llm/ax/compare/24.0.10...24.0.11) (2026-08-27)

### Features

* **axir:** add portable runtime hooks ([#617](https://github.com/ax-llm/ax/issues/617)) ([33ff4a0](https://github.com/ax-llm/ax/commit/33ff4a0639d44cd5979002ba52d880eb8029ad99))

### Bug Fixes

* **deepseek:** preserve medium reasoning effort ([#616](https://github.com/ax-llm/ax/issues/616)) ([5f478be](https://github.com/ax-llm/ax/commit/5f478bef38e78b9296ed0ea94733417ed1a7827a))
* **go:** surface HTTP errors from embed, transcribe and speak ([#615](https://github.com/ax-llm/ax/issues/615)) ([c4851c8](https://github.com/ax-llm/ax/commit/c4851c898e71321aea7b4b4d45c628439dcdb62e))
* **release:** publish merged releases automatically ([#614](https://github.com/ax-llm/ax/issues/614)) ([9879cc1](https://github.com/ax-llm/ax/commit/9879cc13123eb1248144ca21f894631de4fd774d))

## [24.0.11](https://github.com/ax-llm/ax/compare/24.0.9...24.0.10) (2026-08-27)

### Features

* **axir:** add portable runtime hooks ([#617](https://github.com/ax-llm/ax/issues/617)) ([33ff4a0](https://github.com/ax-llm/ax/commit/33ff4a0639d44cd5979002ba52d880eb8029ad99))

### Bug Fixes

* **deepseek:** preserve medium reasoning effort ([#616](https://github.com/ax-llm/ax/issues/616)) ([5f478be](https://github.com/ax-llm/ax/commit/5f478bef38e78b9296ed0ea94733417ed1a7827a))
* **go:** surface HTTP errors from embed, transcribe and speak ([#615](https://github.com/ax-llm/ax/issues/615)) ([c4851c8](https://github.com/ax-llm/ax/commit/c4851c898e71321aea7b4b4d45c628439dcdb62e))
* **release:** publish merged releases automatically ([#614](https://github.com/ax-llm/ax/issues/614)) ([9879cc1](https://github.com/ax-llm/ax/commit/9879cc13123eb1248144ca21f894631de4fd774d))

## [24.0.10](https://github.com/ax-llm/ax/compare/24.0.9...24.0.10) (2026-08-27)

### Features

* **gemini:** support inference service tiers ([#609](https://github.com/ax-llm/ax/issues/609)) ([f7e2dfe](https://github.com/ax-llm/ax/commit/f7e2dfe4cda665b16b9675f7c78fe4f4b4b8197b))

### Bug Fixes

* **axai:** forward the requested embedding size to Gemini ([#612](https://github.com/ax-llm/ax/issues/612)) ([6e2cfb2](https://github.com/ax-llm/ax/commit/6e2cfb2de1ca122e5edd0c8dcc111e0e793398d4))

## [24.0.10](https://github.com/ax-llm/ax/compare/24.0.7...24.0.8) (2026-08-27)

### Features

* **gemini:** support inference service tiers ([#609](https://github.com/ax-llm/ax/issues/609)) ([f7e2dfe](https://github.com/ax-llm/ax/commit/f7e2dfe4cda665b16b9675f7c78fe4f4b4b8197b))

### Bug Fixes

* **axai:** forward the requested embedding size to Gemini ([#612](https://github.com/ax-llm/ax/issues/612)) ([6e2cfb2](https://github.com/ax-llm/ax/commit/6e2cfb2de1ca122e5edd0c8dcc111e0e793398d4))
* **go:** let hosts read the AxError envelope through errors.As ([#610](https://github.com/ax-llm/ax/issues/610)) ([7b4e478](https://github.com/ax-llm/ax/commit/7b4e478b4e81e90bcd589566cf5ea34b7778df32))

## [24.0.8](https://github.com/ax-llm/ax/compare/24.0.7...24.0.8) (2026-08-25)

### Bug Fixes

* **go/goja:** truncate an oversized log line instead of deleting it ([#604](https://github.com/ax-llm/ax/issues/604)) ([736ae2b](https://github.com/ax-llm/ax/commit/736ae2b9f1a3d14572a357133294b046635aff72)), closes [#602](https://github.com/ax-llm/ax/issues/602) [#602](https://github.com/ax-llm/ax/issues/602)

## [24.0.9](https://github.com/ax-llm/ax/compare/24.0.7...24.0.8) (2026-08-27)

### Bug Fixes

* **go:** let hosts read the AxError envelope through errors.As ([#610](https://github.com/ax-llm/ax/issues/610)) ([7b4e478](https://github.com/ax-llm/ax/commit/7b4e478b4e81e90bcd589566cf5ea34b7778df32))

## [24.0.8](https://github.com/ax-llm/ax/compare/24.0.7...24.0.8) (2026-08-25)

### Bug Fixes

* **go/goja:** truncate an oversized log line instead of deleting it ([#604](https://github.com/ax-llm/ax/issues/604)) ([736ae2b](https://github.com/ax-llm/ax/commit/736ae2b9f1a3d14572a357133294b046635aff72)), closes [#602](https://github.com/ax-llm/ax/issues/602) [#602](https://github.com/ax-llm/ax/issues/602)

## [24.0.8](https://github.com/ax-llm/ax/compare/24.0.6...24.0.7) (2026-08-25)

### Bug Fixes

* **go/goja:** truncate an oversized log line instead of deleting it ([#604](https://github.com/ax-llm/ax/issues/604)) ([736ae2b](https://github.com/ax-llm/ax/commit/736ae2b9f1a3d14572a357133294b046635aff72)), closes [#602](https://github.com/ax-llm/ax/issues/602) [#602](https://github.com/ax-llm/ax/issues/602)

## [24.0.7](https://github.com/ax-llm/ax/compare/24.0.6...24.0.7) (2026-08-25)

### Bug Fixes

* **go/goja:** surface console output to the actor as per-turn logs ([#602](https://github.com/ax-llm/ax/issues/602)) ([e8b2618](https://github.com/ax-llm/ax/commit/e8b261853617a203a540c595e2408105785614ad))
* **release:** ignore unrelated local tags ([#601](https://github.com/ax-llm/ax/issues/601)) ([16d893e](https://github.com/ax-llm/ax/commit/16d893e859692ced866c158810be4b7327757075))

## [24.0.7](https://github.com/ax-llm/ax/compare/24.0.5...24.0.6) (2026-08-25)

### Bug Fixes

* **go/goja:** surface console output to the actor as per-turn logs ([#602](https://github.com/ax-llm/ax/issues/602)) ([e8b2618](https://github.com/ax-llm/ax/commit/e8b261853617a203a540c595e2408105785614ad))
* **release:** ignore unrelated local tags ([#601](https://github.com/ax-llm/ax/issues/601)) ([16d893e](https://github.com/ax-llm/ax/commit/16d893e859692ced866c158810be4b7327757075))

## [24.0.6](https://github.com/ax-llm/ax/compare/24.0.5...24.0.6) (2026-08-23)

### Bug Fixes

* **runtime:** throw host callable errors into actor code ([#599](https://github.com/ax-llm/ax/issues/599)) ([b846449](https://github.com/ax-llm/ax/commit/b846449d5d3ef19e05d8623bb42bf43006d433fd))

## [24.0.6](https://github.com/ax-llm/ax/compare/24.0.1...24.0.5) (2026-08-23)

### Bug Fixes

* **runtime:** throw host callable errors into actor code ([#599](https://github.com/ax-llm/ax/issues/599)) ([b846449](https://github.com/ax-llm/ax/commit/b846449d5d3ef19e05d8623bb42bf43006d433fd))

## [24.0.5](https://github.com/ax-llm/ax/compare/24.0.1...24.0.5) (2026-08-23)

### Bug Fixes

* **axir:** preserve native images in provider routing ([#597](https://github.com/ax-llm/ax/issues/597)) ([3751f79](https://github.com/ax-llm/ax/commit/3751f79eda7aa4c3c50bcf2c9a0a458661c36eed))
* **ci:** honor AxIR non-portable exemptions ([#596](https://github.com/ax-llm/ax/issues/596)) ([f0f155c](https://github.com/ax-llm/ax/commit/f0f155c0b14d4340770d26ec6a51c6e6f8321298))
* preserve native images in provider router ([#580](https://github.com/ax-llm/ax/issues/580)) ([f78e287](https://github.com/ax-llm/ax/commit/f78e28737c67f67de7995c9c7aee1b739d58d5b9))
* **webllm:** preserve typed function-result parts on the wire ([#591](https://github.com/ax-llm/ax/issues/591)) ([72f9f73](https://github.com/ax-llm/ax/commit/72f9f732c54d5b1015ba0990e74aa1a755971a0b))

## [24.0.5](https://github.com/ax-llm/ax/compare/24.0.3...24.0.1) (2026-08-23)

### Bug Fixes

* **axir:** preserve native images in provider routing ([#597](https://github.com/ax-llm/ax/issues/597)) ([3751f79](https://github.com/ax-llm/ax/commit/3751f79eda7aa4c3c50bcf2c9a0a458661c36eed))
* **ci:** honor AxIR non-portable exemptions ([#596](https://github.com/ax-llm/ax/issues/596)) ([f0f155c](https://github.com/ax-llm/ax/commit/f0f155c0b14d4340770d26ec6a51c6e6f8321298))
* preserve native images in provider router ([#580](https://github.com/ax-llm/ax/issues/580)) ([f78e287](https://github.com/ax-llm/ax/commit/f78e28737c67f67de7995c9c7aee1b739d58d5b9))
* **webllm:** preserve typed function-result parts on the wire ([#591](https://github.com/ax-llm/ax/issues/591)) ([72f9f73](https://github.com/ax-llm/ax/commit/72f9f732c54d5b1015ba0990e74aa1a755971a0b))

## [24.0.4](https://github.com/ax-llm/ax/compare/24.0.3...24.0.1) (2026-08-22)

### Bug Fixes

* **axir:** preserve native images in provider routing ([#597](https://github.com/ax-llm/ax/issues/597)) ([3751f79](https://github.com/ax-llm/ax/commit/3751f79eda7aa4c3c50bcf2c9a0a458661c36eed))
* **ci:** honor AxIR non-portable exemptions ([#596](https://github.com/ax-llm/ax/issues/596)) ([f0f155c](https://github.com/ax-llm/ax/commit/f0f155c0b14d4340770d26ec6a51c6e6f8321298))
* preserve native images in provider router ([#580](https://github.com/ax-llm/ax/issues/580)) ([f78e287](https://github.com/ax-llm/ax/commit/f78e28737c67f67de7995c9c7aee1b739d58d5b9))
* **webllm:** preserve typed function-result parts on the wire ([#591](https://github.com/ax-llm/ax/issues/591)) ([72f9f73](https://github.com/ax-llm/ax/commit/72f9f732c54d5b1015ba0990e74aa1a755971a0b))

## [24.0.3](https://github.com/ax-llm/ax/compare/24.0.1...24.0.1) (2026-08-21)

## [24.0.2](https://github.com/ax-llm/ax/compare/24.0.0...24.0.1) (2026-08-21)

## [24.0.1](https://github.com/ax-llm/ax/compare/24.0.0...24.0.1) (2026-08-20)

### Features

* add OrcaRouter named deployment profile ([#584](https://github.com/ax-llm/ax/issues/584)) ([95e4fab](https://github.com/ax-llm/ax/commit/95e4fab0c00e62805322989d0993bb9e2269882b))

### Bug Fixes

* **axir:** wrap forced structured-output tool_choice in a function envelope ([#585](https://github.com/ax-llm/ax/issues/585)) ([a7e05ed](https://github.com/ax-llm/ax/commit/a7e05ed2daeba734dc198b5bf5641b63425c9645)), closes [#518](https://github.com/ax-llm/ax/issues/518)
* **profiles:** declare the structured-output modes deepseek and together actually serve ([#586](https://github.com/ax-llm/ax/issues/586)) ([bf2460a](https://github.com/ax-llm/ax/commit/bf2460a5feb4347ea79a678f524695ef9ba231c4))

## [24.0.1](https://github.com/ax-llm/ax/compare/23.0.16...24.0.0) (2026-08-20)

### Features

* add OrcaRouter named deployment profile ([#584](https://github.com/ax-llm/ax/issues/584)) ([95e4fab](https://github.com/ax-llm/ax/commit/95e4fab0c00e62805322989d0993bb9e2269882b))

### Bug Fixes

* **axir:** wrap forced structured-output tool_choice in a function envelope ([#585](https://github.com/ax-llm/ax/issues/585)) ([a7e05ed](https://github.com/ax-llm/ax/commit/a7e05ed2daeba734dc198b5bf5641b63425c9645)), closes [#518](https://github.com/ax-llm/ax/issues/518)
* **profiles:** declare the structured-output modes deepseek and together actually serve ([#586](https://github.com/ax-llm/ax/issues/586)) ([bf2460a](https://github.com/ax-llm/ax/commit/bf2460a5feb4347ea79a678f524695ef9ba231c4))

## [24.0.0](https://github.com/ax-llm/ax/compare/23.0.16...24.0.0) (2026-08-19)

### Features

* add AxGen multi-sampling parity ([#582](https://github.com/ax-llm/ax/issues/582)) ([4483dd8](https://github.com/ax-llm/ax/commit/4483dd85ca2eff4f6f3c34f423c2b0ef3500e752))
* add named AI deployment profiles ([dec44b8](https://github.com/ax-llm/ax/commit/dec44b8fdd4a8e8deb776de0d441385d974e1f27))
* add portable structured output and renewable credentials ([1b3b597](https://github.com/ax-llm/ax/commit/1b3b5979e2a39c391c06f7018dcaef467d58cac8))

### Bug Fixes

* **ci:** recognize provider kwargs term ([97c1032](https://github.com/ax-llm/ax/commit/97c10320462a77f5e4b6b7b7b73b448f361078b1))

## [24.0.0](https://github.com/ax-llm/ax/compare/23.0.15...23.0.16) (2026-08-19)

### Features

* add AxGen multi-sampling parity ([#582](https://github.com/ax-llm/ax/issues/582)) ([4483dd8](https://github.com/ax-llm/ax/commit/4483dd85ca2eff4f6f3c34f423c2b0ef3500e752))
* add named AI deployment profiles ([dec44b8](https://github.com/ax-llm/ax/commit/dec44b8fdd4a8e8deb776de0d441385d974e1f27))
* add portable structured output and renewable credentials ([1b3b597](https://github.com/ax-llm/ax/commit/1b3b5979e2a39c391c06f7018dcaef467d58cac8))

### Bug Fixes

* **ci:** recognize provider kwargs term ([97c1032](https://github.com/ax-llm/ax/commit/97c10320462a77f5e4b6b7b7b73b448f361078b1))

## [23.0.16](https://github.com/ax-llm/ax/compare/23.0.15...23.0.16) (2026-08-17)

### Bug Fixes

* **agent:** document native MCP tools to the RLM actor as mcp.<ns>.tools.<name> ([#575](https://github.com/ax-llm/ax/issues/575)) ([#578](https://github.com/ax-llm/ax/issues/578)) ([d1174c1](https://github.com/ax-llm/ax/commit/d1174c10bbb3944020a423267e560cb6b9f739db))

## Next major

- Breaking changes planned for the next major now live in
  [docs/NEXT_MAJOR.md](docs/NEXT_MAJOR.md). The list below is the 24.0.0 one.
- Added named deployment profiles, `AxAIProfileId`, `AxAIProfileSummary`,
  `axAIProfiles()`, and `axGetAIProfile()`. The deployment name now owns endpoint,
  authentication, capabilities, and model rules; model IDs never select another
  provider's behavior.
- Split official `openai` behavior from conservative `openai-compatible`
  custom endpoints and made unknown profile names an error.
- Removed the profile-only `AxAIAzureOpenAI`, `AxAICohere`, `AxAIDeepSeek`,
  `AxAIDeepSeekResponses`, `AxAIMistral`, `AxAIReka`, and `AxAIGrok` classes.
  Use `ai({ name: '…' })`; existing model enum/catalog exports remain.
- Generated Go, Python, Rust, Java, and C++ factories now resolve the canonical
  AxIR profile manifest and expose only genuine transport clients.
- Verified DeepSeek V4 deployment rules now default an omitted thinking level
  to logical `max`; an explicit `none` still disables thinking where supported.
- Added verified maximum-reasoning defaults for current Grok, Groq GPT-OSS and
  Qwen, Cerebras GPT-OSS and Gemma, and DeepInfra DeepSeek R1 rules. Explicit
  `none` now fails before network I/O for models whose deployment cannot disable
  reasoning; dynamic Hugging Face Router routes remain conservative.
- Added ordered `native`, `function`, and `json_object` structured-output modes
  to profile/model capability resolution and direct AxGen/Agent forward options.
  Explicit unsupported modes now fail before transport.
- Added the exact Vertex Gemma MaaS rule for
  `google/gemma-4-26b-a4b-it-maas`: JSON-object output without native schema,
  maximum thinking by default, nested `enable_thinking`, and
  `reasoning_content` extraction/replay. Unknown Vertex models stay
  conservative.
- Added per-request renewable credential providers across TypeScript and all
  five generated runtimes. Fresh headers override static authentication for
  chat, stream, embeddings, Responses, audio, and retries; completed 401/403
  responses are not replayed automatically.

## [23.0.16](https://github.com/ax-llm/ax/compare/23.0.14...23.0.15) (2026-08-17)

### Bug Fixes

* **agent:** document native MCP tools to the RLM actor as mcp.<ns>.tools.<name> ([#575](https://github.com/ax-llm/ax/issues/575)) ([#578](https://github.com/ax-llm/ax/issues/578)) ([d1174c1](https://github.com/ax-llm/ax/commit/d1174c10bbb3944020a423267e560cb6b9f739db))

## [23.0.15](https://github.com/ax-llm/ax/compare/23.0.14...23.0.15) (2026-08-15)

### Bug Fixes

* **axir:** preserve structured output contracts ([73f1160](https://github.com/ax-llm/ax/commit/73f1160dfe467c3feda0feb1d15f3f411197a70e))
* **mock:** preserve unknown structured output capability ([8836b6d](https://github.com/ax-llm/ax/commit/8836b6d48e335a170ea155f9426555fd99e2f8a3))

## [23.0.15](https://github.com/ax-llm/ax/compare/23.0.13...23.0.14) (2026-08-15)

### Bug Fixes

* **axir:** preserve structured output contracts ([73f1160](https://github.com/ax-llm/ax/commit/73f1160dfe467c3feda0feb1d15f3f411197a70e))
* **mock:** preserve unknown structured output capability ([8836b6d](https://github.com/ax-llm/ax/commit/8836b6d48e335a170ea155f9426555fd99e2f8a3))

## [23.0.14](https://github.com/ax-llm/ax/compare/23.0.13...23.0.14) (2026-08-15)

### Bug Fixes

* **axir:** mark DeepSeek structured outputs unsupported ([bdb08b7](https://github.com/ax-llm/ax/commit/bdb08b788f7b452f54681040e44652fdbc24e0b4))
* **deepseek:** advertise unsupported structured outputs ([36dc421](https://github.com/ax-llm/ax/commit/36dc4218053864e0cfe2e9050860719b352c9c50))
* **openai:** keep every parallel tool call from the Responses API ([#574](https://github.com/ax-llm/ax/issues/574)) ([3a80c93](https://github.com/ax-llm/ax/commit/3a80c93e16e0a499c971bcb58f976d73e7799da3))

## [23.0.14](https://github.com/ax-llm/ax/compare/23.0.12...23.0.13) (2026-08-15)

### Bug Fixes

* **axir:** mark DeepSeek structured outputs unsupported ([bdb08b7](https://github.com/ax-llm/ax/commit/bdb08b788f7b452f54681040e44652fdbc24e0b4))
* **deepseek:** advertise unsupported structured outputs ([36dc421](https://github.com/ax-llm/ax/commit/36dc4218053864e0cfe2e9050860719b352c9c50))
* **openai:** keep every parallel tool call from the Responses API ([#574](https://github.com/ax-llm/ax/issues/574)) ([3a80c93](https://github.com/ax-llm/ax/commit/3a80c93e16e0a499c971bcb58f976d73e7799da3))

## [23.0.13](https://github.com/ax-llm/ax/compare/23.0.12...23.0.13) (2026-08-14)

### Bug Fixes

* port Gemini 3.7 Flash to AxIR ([8cbad4e](https://github.com/ax-llm/ax/commit/8cbad4e9c33543bbb441aed7628543de7bba97c8))
* support DeepSeek reasoning tool loops ([431a56a](https://github.com/ax-llm/ax/commit/431a56a78d9a49e9a3ff77100a0d63f93ec835b5))

## [23.0.13](https://github.com/ax-llm/ax/compare/23.0.11...23.0.12) (2026-08-14)

### Bug Fixes

* port Gemini 3.7 Flash to AxIR ([8cbad4e](https://github.com/ax-llm/ax/commit/8cbad4e9c33543bbb441aed7628543de7bba97c8))
* support DeepSeek reasoning tool loops ([431a56a](https://github.com/ax-llm/ax/commit/431a56a78d9a49e9a3ff77100a0d63f93ec835b5))

## [23.0.12](https://github.com/ax-llm/ax/compare/23.0.11...23.0.12) (2026-08-12)

### Bug Fixes

* **anthropic:** correct Claude Sonnet 5 to its permanent token pricing ([#576](https://github.com/ax-llm/ax/issues/576)) ([526b8fc](https://github.com/ax-llm/ax/commit/526b8fc460125568ada54dbf02f29bba147ab2b4))
* **util:** classify mid-stream caller aborts ([#577](https://github.com/ax-llm/ax/issues/577)) ([91d68cd](https://github.com/ax-llm/ax/commit/91d68cdc75c5a303fbe6f76f5821ff0c7443d6ce))

## [23.0.12](https://github.com/ax-llm/ax/compare/23.0.10...23.0.11) (2026-08-12)

### Bug Fixes

* **anthropic:** correct Claude Sonnet 5 to its permanent token pricing ([#576](https://github.com/ax-llm/ax/issues/576)) ([526b8fc](https://github.com/ax-llm/ax/commit/526b8fc460125568ada54dbf02f29bba147ab2b4))
* **util:** classify mid-stream caller aborts ([#577](https://github.com/ax-llm/ax/issues/577)) ([91d68cd](https://github.com/ax-llm/ax/commit/91d68cdc75c5a303fbe6f76f5821ff0c7443d6ce))

## [23.0.11](https://github.com/ax-llm/ax/compare/23.0.10...23.0.11) (2026-08-07)

### Features

* **axir:** clear portable provider backlog ([486d7fb](https://github.com/ax-llm/ax/commit/486d7fbe7855be0fd50801d1d12c0acc2240252a))

## [23.0.11](https://github.com/ax-llm/ax/compare/23.0.9...23.0.10) (2026-08-07)

### Features

* **axir:** clear portable provider backlog ([486d7fb](https://github.com/ax-llm/ax/commit/486d7fbe7855be0fd50801d1d12c0acc2240252a))

## [23.0.10](https://github.com/ax-llm/ax/compare/23.0.9...23.0.10) (2026-08-05)

### Features

* **openai:** cache breakpoints on GPT-5.6+ and cache write tokens ([#573](https://github.com/ax-llm/ax/issues/573)) ([c05b3e8](https://github.com/ax-llm/ax/commit/c05b3e8c6945c590f5114f7bb6a6ef12e9c38f3f))

### Bug Fixes

* **agent:** preserve usage after failed runs ([d67fced](https://github.com/ax-llm/ax/commit/d67fced2ea766f6ec392cdd98687b4f051fd8f45))
* **ai:** route Vertex multi-region endpoints ([5d56a88](https://github.com/ax-llm/ax/commit/5d56a887e56c30d91ed86dde92d1d9e159e96c1f))
* **util:** browser SSE streams end with a spurious network error ([#571](https://github.com/ax-llm/ax/issues/571)) ([ae0dcee](https://github.com/ax-llm/ax/commit/ae0dceed41fdcd20958942b0a090c22580333712))

## [23.0.10](https://github.com/ax-llm/ax/compare/23.0.8...23.0.9) (2026-08-05)

### Features

* **openai:** cache breakpoints on GPT-5.6+ and cache write tokens ([#573](https://github.com/ax-llm/ax/issues/573)) ([c05b3e8](https://github.com/ax-llm/ax/commit/c05b3e8c6945c590f5114f7bb6a6ef12e9c38f3f))

### Bug Fixes

* **agent:** preserve usage after failed runs ([d67fced](https://github.com/ax-llm/ax/commit/d67fced2ea766f6ec392cdd98687b4f051fd8f45))
* **ai:** route Vertex multi-region endpoints ([5d56a88](https://github.com/ax-llm/ax/commit/5d56a887e56c30d91ed86dde92d1d9e159e96c1f))
* **util:** browser SSE streams end with a spurious network error ([#571](https://github.com/ax-llm/ax/issues/571)) ([ae0dcee](https://github.com/ax-llm/ax/commit/ae0dceed41fdcd20958942b0a090c22580333712))

## [23.0.9](https://github.com/ax-llm/ax/compare/23.0.8...23.0.9) (2026-07-31)

### Features

* **axir:** map GPT-5.6 reasoning effort ([f9d6ae3](https://github.com/ax-llm/ax/commit/f9d6ae3affdc505cf0c0880a8173a057b512c9d2))
* **axir:** port MCP inbound requests and task input ([09a14ad](https://github.com/ax-llm/ax/commit/09a14addf945ac4c91abb824113c358f966f2e70))
* **axir:** port URL arrays and structured stream deltas ([65b1432](https://github.com/ax-llm/ax/commit/65b14323c079975575823722214e0ecdf0bec61f))

### Bug Fixes

* **axir:** publish cleared backlog capabilities ([87ef028](https://github.com/ax-llm/ax/commit/87ef028ca533de39f27185d4d7b1b120a8d71b1c))
* **axir:** split GPT-5.6 reasoning surfaces ([f76a950](https://github.com/ax-llm/ax/commit/f76a950d40fdadb0ae401445a4229157595fb43e))

## [23.0.9](https://github.com/ax-llm/ax/compare/23.0.7...23.0.8) (2026-07-31)

### Features

* **axir:** map GPT-5.6 reasoning effort ([f9d6ae3](https://github.com/ax-llm/ax/commit/f9d6ae3affdc505cf0c0880a8173a057b512c9d2))
* **axir:** port MCP inbound requests and task input ([09a14ad](https://github.com/ax-llm/ax/commit/09a14addf945ac4c91abb824113c358f966f2e70))
* **axir:** port URL arrays and structured stream deltas ([65b1432](https://github.com/ax-llm/ax/commit/65b14323c079975575823722214e0ecdf0bec61f))

### Bug Fixes

* **axir:** publish cleared backlog capabilities ([87ef028](https://github.com/ax-llm/ax/commit/87ef028ca533de39f27185d4d7b1b120a8d71b1c))
* **axir:** split GPT-5.6 reasoning surfaces ([f76a950](https://github.com/ax-llm/ax/commit/f76a950d40fdadb0ae401445a4229157595fb43e))

## [23.0.8](https://github.com/ax-llm/ax/compare/23.0.7...23.0.8) (2026-07-31)

### Bug Fixes

* **openai:** stop sending max reasoning effort on the chat path ([#569](https://github.com/ax-llm/ax/issues/569)) ([d749bdd](https://github.com/ax-llm/ax/commit/d749bdd38df2884a64e117641349c7c4536270b2))

## [23.0.8](https://github.com/ax-llm/ax/compare/23.0.6...23.0.7) (2026-07-31)

### Bug Fixes

* **openai:** stop sending max reasoning effort on the chat path ([#569](https://github.com/ax-llm/ax/issues/569)) ([d749bdd](https://github.com/ax-llm/ax/commit/d749bdd38df2884a64e117641349c7c4536270b2))

## [23.0.7](https://github.com/ax-llm/ax/compare/23.0.6...23.0.7) (2026-07-31)

### Features

* **axir:** add modern MCP semantic foundations ([75ae884](https://github.com/ax-llm/ax/commit/75ae884cbb268037926dd4a266da30321bbff011))
* **axir:** port actor multi-fence rejection ([e872fbb](https://github.com/ax-llm/ax/commit/e872fbb994e0c2ed22c2136756420806c959fd8a))
* **axir:** port dual-era MCP client ([e43afb3](https://github.com/ax-llm/ax/commit/e43afb35854c370a637f13acf416668f263c7efb))
* **axir:** port managed Gemini context caching ([e843410](https://github.com/ax-llm/ax/commit/e8434104a87b536dad1d19ecd2b036cf24960b27))
* **axir:** port MCP cacheable results ([2067e57](https://github.com/ax-llm/ax/commit/2067e579c0147530133e59ecc115b3a5c02b6990))
* **axir:** port MCP OAuth issuer validation ([82272c5](https://github.com/ax-llm/ax/commit/82272c59c56a083e80f44e941ff1637acd5d10af))
* **axir:** port MCP subscriptions listen ([400092a](https://github.com/ax-llm/ax/commit/400092a28d43f10fd876e59c90e92d699110ef1c))
* **axir:** port MCP Tasks v2 ([bfe2f5a](https://github.com/ax-llm/ax/commit/bfe2f5ab07bd1c815534cf631fc057b05bfd7758))
* **axir:** port modern MCP transport headers ([afaae69](https://github.com/ax-llm/ax/commit/afaae6931c3d9911ef6e4399ac3df3c0ee402f19))
* **axir:** port roots-first MCP MRTR ([0935411](https://github.com/ax-llm/ax/commit/093541147aa43ff543cd0befc2f8c6b749ff81af))
* **axir:** verify modern MCP round trips ([c6253f5](https://github.com/ax-llm/ax/commit/c6253f57ebdb3f5d4359338a7f32366b02de9665))
* **mcp:** add 2026-07-28 protocol types ([dceed8b](https://github.com/ax-llm/ax/commit/dceed8b45870325f80bb82551e5662cf09e11d10))
* **mcp:** add dual-era stateless client core ([d5c3b5f](https://github.com/ax-llm/ax/commit/d5c3b5f97f0e2d4d239cab000c5d4b869d8ddc3a))
* **mcp:** add modern transport header plumbing ([4b3bf5b](https://github.com/ax-llm/ax/commit/4b3bf5b3b4172616c7600c928b80352e31079a07))
* **mcp:** add schema-driven parameter headers ([f55a529](https://github.com/ax-llm/ax/commit/f55a5297d68b20c3365357b74623a41806d8e623))
* **mcp:** add subscriptions and cache TTL ([2907843](https://github.com/ax-llm/ax/commit/29078437badf25fed3e1b7ead3812b61a972d169))
* **mcp:** add tasks extension v2 ([5ac2f72](https://github.com/ax-llm/ax/commit/5ac2f72e8b68c2999f248d29213fbd9735f67841))
* **mcp:** add typed protocol and oauth issuer errors ([933fe0a](https://github.com/ax-llm/ax/commit/933fe0a8d780f5d31d49fdb079b38897062951b5))
* **mcp:** define modern port boundaries ([db2714d](https://github.com/ax-llm/ax/commit/db2714d0729d223dc2b3af8b318d82684fed5567))
* **mcp:** document dual-era client ([4d479b9](https://github.com/ax-llm/ax/commit/4d479b97f933b977c6c79d98fe2fc4b984fb7b96))
* **mcp:** port MRTR elicitation ([f053c73](https://github.com/ax-llm/ax/commit/f053c737285a7a6dea38f9b653fb601d402d4658))
* **mcp:** port OAuth discovery and grants ([ca86192](https://github.com/ax-llm/ax/commit/ca8619226fe91d893f0e5b51c3ce76a774057456))
* **mcp:** support multi round-trip requests ([2bb681f](https://github.com/ax-llm/ax/commit/2bb681f310bce68d46c45fb24279fde3b3e4e686))
* **openai:** add GPT-5.6 model family support ([#568](https://github.com/ax-llm/ax/issues/568)) ([0bbccda](https://github.com/ax-llm/ax/commit/0bbccdac3c9d789dd12d62286a63c191233837a8))

### Bug Fixes

* **mcp:** validate subscription acknowledgements ([42377de](https://github.com/ax-llm/ax/commit/42377de43c399892593864dd86bd43c4eec3cee4))
* stop duplicating object array items when streaming structured output ([#565](https://github.com/ax-llm/ax/issues/565)) ([f414c6d](https://github.com/ax-llm/ax/commit/f414c6d7b7038e611bc0d3f66b633a14d65aadd3)), closes [#564](https://github.com/ax-llm/ax/issues/564) [#568](https://github.com/ax-llm/ax/issues/568)
* validate url arrays per-item instead of on the whole array ([#567](https://github.com/ax-llm/ax/issues/567)) ([87a6720](https://github.com/ax-llm/ax/commit/87a6720829b6937909ecc6da6cae993de4c5a73c))

## [23.0.7](https://github.com/ax-llm/ax/compare/23.0.5...23.0.6) (2026-07-31)

### Features

* **axir:** add modern MCP semantic foundations ([75ae884](https://github.com/ax-llm/ax/commit/75ae884cbb268037926dd4a266da30321bbff011))
* **axir:** port actor multi-fence rejection ([e872fbb](https://github.com/ax-llm/ax/commit/e872fbb994e0c2ed22c2136756420806c959fd8a))
* **axir:** port dual-era MCP client ([e43afb3](https://github.com/ax-llm/ax/commit/e43afb35854c370a637f13acf416668f263c7efb))
* **axir:** port managed Gemini context caching ([e843410](https://github.com/ax-llm/ax/commit/e8434104a87b536dad1d19ecd2b036cf24960b27))
* **axir:** port MCP cacheable results ([2067e57](https://github.com/ax-llm/ax/commit/2067e579c0147530133e59ecc115b3a5c02b6990))
* **axir:** port MCP OAuth issuer validation ([82272c5](https://github.com/ax-llm/ax/commit/82272c59c56a083e80f44e941ff1637acd5d10af))
* **axir:** port MCP subscriptions listen ([400092a](https://github.com/ax-llm/ax/commit/400092a28d43f10fd876e59c90e92d699110ef1c))
* **axir:** port MCP Tasks v2 ([bfe2f5a](https://github.com/ax-llm/ax/commit/bfe2f5ab07bd1c815534cf631fc057b05bfd7758))
* **axir:** port modern MCP transport headers ([afaae69](https://github.com/ax-llm/ax/commit/afaae6931c3d9911ef6e4399ac3df3c0ee402f19))
* **axir:** port roots-first MCP MRTR ([0935411](https://github.com/ax-llm/ax/commit/093541147aa43ff543cd0befc2f8c6b749ff81af))
* **axir:** verify modern MCP round trips ([c6253f5](https://github.com/ax-llm/ax/commit/c6253f57ebdb3f5d4359338a7f32366b02de9665))
* **mcp:** add 2026-07-28 protocol types ([dceed8b](https://github.com/ax-llm/ax/commit/dceed8b45870325f80bb82551e5662cf09e11d10))
* **mcp:** add dual-era stateless client core ([d5c3b5f](https://github.com/ax-llm/ax/commit/d5c3b5f97f0e2d4d239cab000c5d4b869d8ddc3a))
* **mcp:** add modern transport header plumbing ([4b3bf5b](https://github.com/ax-llm/ax/commit/4b3bf5b3b4172616c7600c928b80352e31079a07))
* **mcp:** add schema-driven parameter headers ([f55a529](https://github.com/ax-llm/ax/commit/f55a5297d68b20c3365357b74623a41806d8e623))
* **mcp:** add subscriptions and cache TTL ([2907843](https://github.com/ax-llm/ax/commit/29078437badf25fed3e1b7ead3812b61a972d169))
* **mcp:** add tasks extension v2 ([5ac2f72](https://github.com/ax-llm/ax/commit/5ac2f72e8b68c2999f248d29213fbd9735f67841))
* **mcp:** add typed protocol and oauth issuer errors ([933fe0a](https://github.com/ax-llm/ax/commit/933fe0a8d780f5d31d49fdb079b38897062951b5))
* **mcp:** define modern port boundaries ([db2714d](https://github.com/ax-llm/ax/commit/db2714d0729d223dc2b3af8b318d82684fed5567))
* **mcp:** document dual-era client ([4d479b9](https://github.com/ax-llm/ax/commit/4d479b97f933b977c6c79d98fe2fc4b984fb7b96))
* **mcp:** port MRTR elicitation ([f053c73](https://github.com/ax-llm/ax/commit/f053c737285a7a6dea38f9b653fb601d402d4658))
* **mcp:** port OAuth discovery and grants ([ca86192](https://github.com/ax-llm/ax/commit/ca8619226fe91d893f0e5b51c3ce76a774057456))
* **mcp:** support multi round-trip requests ([2bb681f](https://github.com/ax-llm/ax/commit/2bb681f310bce68d46c45fb24279fde3b3e4e686))
* **openai:** add GPT-5.6 model family support ([#568](https://github.com/ax-llm/ax/issues/568)) ([0bbccda](https://github.com/ax-llm/ax/commit/0bbccdac3c9d789dd12d62286a63c191233837a8))

### Bug Fixes

* **mcp:** validate subscription acknowledgements ([42377de](https://github.com/ax-llm/ax/commit/42377de43c399892593864dd86bd43c4eec3cee4))
* stop duplicating object array items when streaming structured output ([#565](https://github.com/ax-llm/ax/issues/565)) ([f414c6d](https://github.com/ax-llm/ax/commit/f414c6d7b7038e611bc0d3f66b633a14d65aadd3)), closes [#564](https://github.com/ax-llm/ax/issues/564) [#568](https://github.com/ax-llm/ax/issues/568)
* validate url arrays per-item instead of on the whole array ([#567](https://github.com/ax-llm/ax/issues/567)) ([87a6720](https://github.com/ax-llm/ax/commit/87a6720829b6937909ecc6da6cae993de4c5a73c))

## [23.0.6](https://github.com/ax-llm/ax/compare/23.0.5...23.0.6) (2026-07-29)

### Bug Fixes

* **agent:** reject multiple code blocks per turn ([#563](https://github.com/ax-llm/ax/issues/563)) ([1ef0968](https://github.com/ax-llm/ax/commit/1ef0968cc0b7bd26ec6c0506e929834d2ff837af))
* **ai:** recover from stale context caches ([906d8c5](https://github.com/ax-llm/ax/commit/906d8c5785c4f388c19ae5c3730274a95617753f))

## [23.0.6](https://github.com/ax-llm/ax/compare/23.0.4...23.0.5) (2026-07-29)

### Bug Fixes

* **agent:** reject multiple code blocks per turn ([#563](https://github.com/ax-llm/ax/issues/563)) ([1ef0968](https://github.com/ax-llm/ax/commit/1ef0968cc0b7bd26ec6c0506e929834d2ff837af))
* **ai:** recover from stale context caches ([906d8c5](https://github.com/ax-llm/ax/commit/906d8c5785c4f388c19ae5c3730274a95617753f))

## [23.0.5](https://github.com/ax-llm/ax/compare/23.0.4...23.0.5) (2026-07-24)

### Bug Fixes

* **agent:** preserve usage context in internal summaries ([0d10c43](https://github.com/ax-llm/ax/commit/0d10c4308fc48d8d77e700bc36c649f9cef84b24))

## [23.0.5](https://github.com/ax-llm/ax/compare/23.0.3...23.0.4) (2026-07-24)

### Bug Fixes

* **agent:** preserve usage context in internal summaries ([0d10c43](https://github.com/ax-llm/ax/commit/0d10c4308fc48d8d77e700bc36c649f9cef84b24))

## [23.0.4](https://github.com/ax-llm/ax/compare/23.0.3...23.0.4) (2026-07-23)

### Features

* **ai:** add adaptive balancer routing ([0f26c05](https://github.com/ax-llm/ax/commit/0f26c05ef2201b9c97b981510d89d38d56be4928))
* **ai:** add portable global usage observer ([4ad1a33](https://github.com/ax-llm/ax/commit/4ad1a3307c988cb4a74dc3ea874255d24368b095))
* **axir:** enforce AxAgent semantic parity ([7d4947a](https://github.com/ax-llm/ax/commit/7d4947aa1097348dac170a80f73c6bf4601ff65e))
* **axir:** port adaptive balancer routing ([1b74dc0](https://github.com/ax-llm/ax/commit/1b74dc0c59a5be34fc7f7ed5265c2bf0382146bf))

### Bug Fixes

* **axir:** refresh agent parity inventory ([52a26bb](https://github.com/ax-llm/ax/commit/52a26bb30f48566ad23bdd3ad78779a760515b2f))
* **ci:** add adaptive routing spelling terms ([59ac880](https://github.com/ax-llm/ax/commit/59ac880d2d851257ba1ae3c1ce295c1592e5ebfd))

## [23.0.4](https://github.com/ax-llm/ax/compare/23.0.2...23.0.3) (2026-07-23)

### Features

* **ai:** add adaptive balancer routing ([0f26c05](https://github.com/ax-llm/ax/commit/0f26c05ef2201b9c97b981510d89d38d56be4928))
* **ai:** add portable global usage observer ([4ad1a33](https://github.com/ax-llm/ax/commit/4ad1a3307c988cb4a74dc3ea874255d24368b095))
* **axir:** enforce AxAgent semantic parity ([7d4947a](https://github.com/ax-llm/ax/commit/7d4947aa1097348dac170a80f73c6bf4601ff65e))
* **axir:** port adaptive balancer routing ([1b74dc0](https://github.com/ax-llm/ax/commit/1b74dc0c59a5be34fc7f7ed5265c2bf0382146bf))

### Bug Fixes

* **axir:** refresh agent parity inventory ([52a26bb](https://github.com/ax-llm/ax/commit/52a26bb30f48566ad23bdd3ad78779a760515b2f))
* **ci:** add adaptive routing spelling terms ([59ac880](https://github.com/ax-llm/ax/commit/59ac880d2d851257ba1ae3c1ce295c1592e5ebfd))

## [23.0.3](https://github.com/ax-llm/ax/compare/23.0.2...23.0.3) (2026-07-21)

### Features

* **axir:** port new Gemini Flash models ([d25acf2](https://github.com/ax-llm/ax/commit/d25acf280d7f7e8c8a44cc93bab813af9dacf766))
* **gemini:** add 3.6 Flash and 3.5 Flash-Lite ([3fb5a8a](https://github.com/ax-llm/ax/commit/3fb5a8a41b5aab69a826e5ec4722360226dc1bec))

## [23.0.3](https://github.com/ax-llm/ax/compare/23.0.1...23.0.2) (2026-07-21)

### Features

* **axir:** port new Gemini Flash models ([d25acf2](https://github.com/ax-llm/ax/commit/d25acf280d7f7e8c8a44cc93bab813af9dacf766))
* **gemini:** add 3.6 Flash and 3.5 Flash-Lite ([3fb5a8a](https://github.com/ax-llm/ax/commit/3fb5a8a41b5aab69a826e5ec4722360226dc1bec))

## [23.0.2](https://github.com/ax-llm/ax/compare/23.0.1...23.0.2) (2026-07-21)

### ⚠ BREAKING CHANGES

* remove flow.fromMermaid/toMermaid — flow(text) and toString() are the API

### Features

* accept mermaid text in flow() and render flows via toString() ([f83bbf7](https://github.com/ax-llm/ax/commit/f83bbf72e91b75faa45befcc6f1a3e619776c1fc))
* add MCP catalog subscriptions and event runtime ([669d22f](https://github.com/ax-llm/ax/commit/669d22f50fd683c057a77584b7e2a361635fce2a))
* add multilingual Ax Academy ([1535efa](https://github.com/ax-llm/ax/commit/1535efa4fd2b30e7d129cf1ab5126b95f2f7727b))
* **axir:** port ACE shape guard, playbook attach, citations, stage instruction, verified evolve, anthropic adaptive fixes ([1e1e849](https://github.com/ax-llm/ax/commit/1e1e849eb2c09f36068f15f885e2f0e66fddf68d))
* **axir:** port extended signature grammar ([08d6494](https://github.com/ax-llm/ax/commit/08d64949a801a03ae531352a29e4406c7d053112))
* **axir:** port flow mermaid dialect ([3e88dbf](https://github.com/ax-llm/ax/commit/3e88dbf0fd850fe91bdff6d2fbf9df44fc249ef2))
* compile mermaid flowcharts into runnable flows via flow.fromMermaid() ([7702484](https://github.com/ax-llm/ax/commit/7702484f106d7ace5392c43bf1a5ac396948afdc))
* deepen Ax Academy mastery learning ([7cd788c](https://github.com/ax-llm/ax/commit/7cd788c0fb2e877d59b396960a7492a748e12462))
* **event:** add conforming SQLite event store ([c285545](https://github.com/ax-llm/ax/commit/c2855458b00409187ff366f2486465db09129626))
* **event:** add verified UCP webhook runtime ([a45be52](https://github.com/ax-llm/ax/commit/a45be52e82e2f8f9569929692544ea4579e17811))
* **event:** add volatile AxEventRuntime core ([4785634](https://github.com/ax-llm/ax/commit/47856347b35aed15f2ec0f7884c235f0868c3f88))
* **event:** bridge MCP notifications and tasks ([0a9a35d](https://github.com/ax-llm/ax/commit/0a9a35d3b5c5e09398c16f805c0fe25a0810ffb1))
* **event:** port deterministic runtime through AxIR ([f4aad7a](https://github.com/ax-llm/ax/commit/f4aad7ac0a10cb7d8c7484b52c8d72be7243caa0))
* extend signature string grammar with modifier bags and nested objects ([2f6b422](https://github.com/ax-llm/ax/commit/2f6b42236de482fda6e711d3f0e613ce285fcfff))
* infer extended signature grammar at the type level ([e7a8e3a](https://github.com/ax-llm/ax/commit/e7a8e3a8445f1611807d2d8e2447c7fa95534f93))
* make Ax Academy newbie-first ([e064894](https://github.com/ax-llm/ax/commit/e0648944a2d9074847a42e0a79cb0c14bceb6f89))
* **mcp:** add native MCP and UCP execution ([9c05203](https://github.com/ax-llm/ax/commit/9c0520371669a553eed605351fdd5417a734da1f))
* preserve isOptional and class-option unions in signature field-addition types ([766bd99](https://github.com/ax-llm/ax/commit/766bd99c020e78008cf9a32de3fa5a8dfa9a852e))
* remove flow.fromMermaid/toMermaid — flow(text) and toString() are the API ([f066578](https://github.com/ax-llm/ax/commit/f0665780ed244d613c73bbb1ab2a607117bb7a50))
* render AxFlow as mermaid via toMermaid() ([8ae55b4](https://github.com/ax-llm/ax/commit/8ae55b41746b488e682765e0edb9b1c8e93ede98))

### Bug Fixes

* accept any whitespace after the description in type-level signatures ([f283f2e](https://github.com/ax-llm/ax/commit/f283f2e0bf7cd0cbfd31d1b877744fb4c8164eda))
* accept any whitespace around -> in the type-level signature splitter ([91c072f](https://github.com/ax-llm/ax/commit/91c072f7f5e5e3109cdc5403771b484396bdc15f))
* bump the academy page lockstep count in the website link checker ([25ebc12](https://github.com/ax-llm/ax/commit/25ebc128a1279e29d8bb0554885ee421c2efcfab))
* clarify Ax Academy headline ([790637c](https://github.com/ax-llm/ax/commit/790637c40898beeb44f395b4b390941b865bfbef))
* **docs:** make the subsystem-s mermaid example's class field output-only ([6b68661](https://github.com/ax-llm/ax/commit/6b6866147922076f09776de4f32fd9132a126f35))
* enforce Academy question API coverage ([fd7dcb0](https://github.com/ax-llm/ax/commit/fd7dcb0c1e11415b3340b7fe2ca7b925d69f79be))
* **event:** complete runtime landing repair ([4771325](https://github.com/ax-llm/ax/commit/47713253fd742e849d6c13b05e12b83fb9b31509))
* **flow:** see through branch/while steps in signature inference ([d4b5246](https://github.com/ax-llm/ax/commit/d4b524635e22b6ee00d91dfee491dcec23025fb3))
* polish Academy lesson states ([31f293d](https://github.com/ax-llm/ax/commit/31f293d0ebe925f398e3310055e4d2b6ef3b1b2e))
* repair event runtime CI build ([8ef7d05](https://github.com/ax-llm/ax/commit/8ef7d055642b98356f2ad7afd41446c9433e3bf4))
* reword comment for spelling gate ([27e2273](https://github.com/ax-llm/ax/commit/27e2273992c4379b317ab9e575a8ca6f859b7094))
* silence unused-variable lint warning in mermaid node resolution ([471f129](https://github.com/ax-llm/ax/commit/471f129ce1daf383f66fba2be2bd9f043eb5add2))
* simplify Ax Academy hero layout ([478c21d](https://github.com/ax-llm/ax/commit/478c21da2040be7c3d50540bb84f28f608cfa7eb))
* **test:** migrate concurrent inference-fix regression tests off removed fromMermaid ([be74a16](https://github.com/ax-llm/ax/commit/be74a16dd6f194390a6b44d421865786a6008db4))

### Reverts

* Revert "chore(axir): drop mermaid + extended-grammar ports-parity entries" ([9e73091](https://github.com/ax-llm/ax/commit/9e73091398c1ffb5b4f4acaf13eccb947211ecbe))

## [23.0.2](https://github.com/ax-llm/ax/compare/23.0.0...23.0.1) (2026-07-21)

### ⚠ BREAKING CHANGES

* remove flow.fromMermaid/toMermaid — flow(text) and toString() are the API

### Features

* accept mermaid text in flow() and render flows via toString() ([f83bbf7](https://github.com/ax-llm/ax/commit/f83bbf72e91b75faa45befcc6f1a3e619776c1fc))
* add MCP catalog subscriptions and event runtime ([669d22f](https://github.com/ax-llm/ax/commit/669d22f50fd683c057a77584b7e2a361635fce2a))
* add multilingual Ax Academy ([1535efa](https://github.com/ax-llm/ax/commit/1535efa4fd2b30e7d129cf1ab5126b95f2f7727b))
* **axir:** port ACE shape guard, playbook attach, citations, stage instruction, verified evolve, anthropic adaptive fixes ([1e1e849](https://github.com/ax-llm/ax/commit/1e1e849eb2c09f36068f15f885e2f0e66fddf68d))
* **axir:** port extended signature grammar ([08d6494](https://github.com/ax-llm/ax/commit/08d64949a801a03ae531352a29e4406c7d053112))
* **axir:** port flow mermaid dialect ([3e88dbf](https://github.com/ax-llm/ax/commit/3e88dbf0fd850fe91bdff6d2fbf9df44fc249ef2))
* compile mermaid flowcharts into runnable flows via flow.fromMermaid() ([7702484](https://github.com/ax-llm/ax/commit/7702484f106d7ace5392c43bf1a5ac396948afdc))
* deepen Ax Academy mastery learning ([7cd788c](https://github.com/ax-llm/ax/commit/7cd788c0fb2e877d59b396960a7492a748e12462))
* **event:** add conforming SQLite event store ([c285545](https://github.com/ax-llm/ax/commit/c2855458b00409187ff366f2486465db09129626))
* **event:** add verified UCP webhook runtime ([a45be52](https://github.com/ax-llm/ax/commit/a45be52e82e2f8f9569929692544ea4579e17811))
* **event:** add volatile AxEventRuntime core ([4785634](https://github.com/ax-llm/ax/commit/47856347b35aed15f2ec0f7884c235f0868c3f88))
* **event:** bridge MCP notifications and tasks ([0a9a35d](https://github.com/ax-llm/ax/commit/0a9a35d3b5c5e09398c16f805c0fe25a0810ffb1))
* **event:** port deterministic runtime through AxIR ([f4aad7a](https://github.com/ax-llm/ax/commit/f4aad7ac0a10cb7d8c7484b52c8d72be7243caa0))
* extend signature string grammar with modifier bags and nested objects ([2f6b422](https://github.com/ax-llm/ax/commit/2f6b42236de482fda6e711d3f0e613ce285fcfff))
* infer extended signature grammar at the type level ([e7a8e3a](https://github.com/ax-llm/ax/commit/e7a8e3a8445f1611807d2d8e2447c7fa95534f93))
* make Ax Academy newbie-first ([e064894](https://github.com/ax-llm/ax/commit/e0648944a2d9074847a42e0a79cb0c14bceb6f89))
* **mcp:** add native MCP and UCP execution ([9c05203](https://github.com/ax-llm/ax/commit/9c0520371669a553eed605351fdd5417a734da1f))
* preserve isOptional and class-option unions in signature field-addition types ([766bd99](https://github.com/ax-llm/ax/commit/766bd99c020e78008cf9a32de3fa5a8dfa9a852e))
* remove flow.fromMermaid/toMermaid — flow(text) and toString() are the API ([f066578](https://github.com/ax-llm/ax/commit/f0665780ed244d613c73bbb1ab2a607117bb7a50))
* render AxFlow as mermaid via toMermaid() ([8ae55b4](https://github.com/ax-llm/ax/commit/8ae55b41746b488e682765e0edb9b1c8e93ede98))

### Bug Fixes

* accept any whitespace after the description in type-level signatures ([f283f2e](https://github.com/ax-llm/ax/commit/f283f2e0bf7cd0cbfd31d1b877744fb4c8164eda))
* accept any whitespace around -> in the type-level signature splitter ([91c072f](https://github.com/ax-llm/ax/commit/91c072f7f5e5e3109cdc5403771b484396bdc15f))
* bump the academy page lockstep count in the website link checker ([25ebc12](https://github.com/ax-llm/ax/commit/25ebc128a1279e29d8bb0554885ee421c2efcfab))
* clarify Ax Academy headline ([790637c](https://github.com/ax-llm/ax/commit/790637c40898beeb44f395b4b390941b865bfbef))
* **docs:** make the subsystem-s mermaid example's class field output-only ([6b68661](https://github.com/ax-llm/ax/commit/6b6866147922076f09776de4f32fd9132a126f35))
* enforce Academy question API coverage ([fd7dcb0](https://github.com/ax-llm/ax/commit/fd7dcb0c1e11415b3340b7fe2ca7b925d69f79be))
* **event:** complete runtime landing repair ([4771325](https://github.com/ax-llm/ax/commit/47713253fd742e849d6c13b05e12b83fb9b31509))
* **flow:** see through branch/while steps in signature inference ([d4b5246](https://github.com/ax-llm/ax/commit/d4b524635e22b6ee00d91dfee491dcec23025fb3))
* polish Academy lesson states ([31f293d](https://github.com/ax-llm/ax/commit/31f293d0ebe925f398e3310055e4d2b6ef3b1b2e))
* repair event runtime CI build ([8ef7d05](https://github.com/ax-llm/ax/commit/8ef7d055642b98356f2ad7afd41446c9433e3bf4))
* reword comment for spelling gate ([27e2273](https://github.com/ax-llm/ax/commit/27e2273992c4379b317ab9e575a8ca6f859b7094))
* silence unused-variable lint warning in mermaid node resolution ([471f129](https://github.com/ax-llm/ax/commit/471f129ce1daf383f66fba2be2bd9f043eb5add2))
* simplify Ax Academy hero layout ([478c21d](https://github.com/ax-llm/ax/commit/478c21da2040be7c3d50540bb84f28f608cfa7eb))
* **test:** migrate concurrent inference-fix regression tests off removed fromMermaid ([be74a16](https://github.com/ax-llm/ax/commit/be74a16dd6f194390a6b44d421865786a6008db4))

### Reverts

* Revert "chore(axir): drop mermaid + extended-grammar ports-parity entries" ([9e73091](https://github.com/ax-llm/ax/commit/9e73091398c1ffb5b4f4acaf13eccb947211ecbe))

## [23.0.1](https://github.com/ax-llm/ax/compare/23.0.0...23.0.1) (2026-07-14)

### Features

* **agent:** agent.improve() — failure-driven repair with regression-validated acceptance ([994aac0](https://github.com/ax-llm/ax/commit/994aac0e6a7932eb02d6855f5ba8dbaf651e2f3c))
* **agent:** construction-time playbook with run-end failure learning ([87be227](https://github.com/ax-llm/ax/commit/87be2273faca24a14e3a4704e42b0477c8dac29c))
* **agent:** opt-in chain-of-evidence citations on the responder ([12fe8d0](https://github.com/ax-llm/ax/commit/12fe8d0b81f256b482dbdc782dffa3879e5f971f))
* **website:** keep docs side-nav position across pages; chain next page on scroll ([f4f16fc](https://github.com/ax-llm/ax/commit/f4f16fc1c854353b3adf0399ce2936f04d2e9f00))
* **website:** rework homepage top of page around the real moat ([5ef34b7](https://github.com/ax-llm/ax/commit/5ef34b743dbd987aac053f20c8befedb0624181d))

### Bug Fixes

* **agent:** correctness fixes from adversarial review of P1-P3 ([f4d4ac8](https://github.com/ax-llm/ax/commit/f4d4ac8deb71c7e7c2be1dbaa84579892db08b98))
* **agent:** revive the dead stage ::instruction knob; playbook dedupe re-learns pruned lessons; improve() runsPerTask ([052fe52](https://github.com/ax-llm/ax/commit/052fe52d05ab80f4c008f5ee166774fbc2246289))
* **anthropic:** omit sampling params on all adaptive models, not just Opus 4.7+ ([#560](https://github.com/ax-llm/ax/issues/560)) ([10eecc9](https://github.com/ax-llm/ax/commit/10eecc9dccee135af7a7175c1f84162b64d9934c))
* **anthropic:** request summarized thinking display on adaptive models ([#561](https://github.com/ax-llm/ax/issues/561)) ([61bea23](https://github.com/ax-llm/ax/commit/61bea23f346f61a5821f347a8972c18047af037c)), closes [#560](https://github.com/ax-llm/ax/issues/560)
* **website:** stop hero example swaps from reflowing the page; calmer two-line h1 ([1758469](https://github.com/ax-llm/ax/commit/17584697655efa1b38748a89cf6651255a48d038))

## [23.0.1](https://github.com/ax-llm/ax/compare/22.0.9...23.0.0) (2026-07-14)

### Features

* **agent:** agent.improve() — failure-driven repair with regression-validated acceptance ([994aac0](https://github.com/ax-llm/ax/commit/994aac0e6a7932eb02d6855f5ba8dbaf651e2f3c))
* **agent:** construction-time playbook with run-end failure learning ([87be227](https://github.com/ax-llm/ax/commit/87be2273faca24a14e3a4704e42b0477c8dac29c))
* **agent:** opt-in chain-of-evidence citations on the responder ([12fe8d0](https://github.com/ax-llm/ax/commit/12fe8d0b81f256b482dbdc782dffa3879e5f971f))
* **website:** keep docs side-nav position across pages; chain next page on scroll ([f4f16fc](https://github.com/ax-llm/ax/commit/f4f16fc1c854353b3adf0399ce2936f04d2e9f00))
* **website:** rework homepage top of page around the real moat ([5ef34b7](https://github.com/ax-llm/ax/commit/5ef34b743dbd987aac053f20c8befedb0624181d))

### Bug Fixes

* **agent:** correctness fixes from adversarial review of P1-P3 ([f4d4ac8](https://github.com/ax-llm/ax/commit/f4d4ac8deb71c7e7c2be1dbaa84579892db08b98))
* **agent:** revive the dead stage ::instruction knob; playbook dedupe re-learns pruned lessons; improve() runsPerTask ([052fe52](https://github.com/ax-llm/ax/commit/052fe52d05ab80f4c008f5ee166774fbc2246289))
* **anthropic:** omit sampling params on all adaptive models, not just Opus 4.7+ ([#560](https://github.com/ax-llm/ax/issues/560)) ([10eecc9](https://github.com/ax-llm/ax/commit/10eecc9dccee135af7a7175c1f84162b64d9934c))
* **anthropic:** request summarized thinking display on adaptive models ([#561](https://github.com/ax-llm/ax/issues/561)) ([61bea23](https://github.com/ax-llm/ax/commit/61bea23f346f61a5821f347a8972c18047af037c)), closes [#560](https://github.com/ax-llm/ax/issues/560)
* **website:** stop hero example swaps from reflowing the page; calmer two-line h1 ([1758469](https://github.com/ax-llm/ax/commit/17584697655efa1b38748a89cf6651255a48d038))

## [23.0.0](https://github.com/ax-llm/ax/compare/22.0.9...23.0.0) (2026-07-05)

### Features

* **agent:** auto-upgrade smart defaults for discovery and context fields ([c114323](https://github.com/ax-llm/ax/commit/c1143238765bd7ae85fe17678d7013f23e6f9238))
* **agent:** direct-respond — distiller respond(task, evidence) skips the executor ([8df3c3c](https://github.com/ax-llm/ax/commit/8df3c3c2b715c70ec77441453079a089cd3ea547))
* **agent:** direct-respond live eval gate — 0 false-skips, 100% skip recall on both pinned models ([30669f1](https://github.com/ax-llm/ax/commit/30669f163981dc81928cb8cb16b937c43093b5f0))
* **agent:** shape hints in evidence descriptors and context metadata ([3306475](https://github.com/ax-llm/ax/commit/3306475085414d36aee4411ad2466e08e53bef8a))
* **agent:** shared runtime session across distiller/executor phases ([2395334](https://github.com/ax-llm/ax/commit/23953349a02a5f3b43845d69dbba99033919cf75))
* **agent:** unified relevance layer with catalog-backed search and advisory hints ([6840ab3](https://github.com/ax-llm/ax/commit/6840ab390a69bdb3e0e52a35c72c26b33b994329))
* **axir:** port agent backlog to generated packages ([d22f09d](https://github.com/ax-llm/ax/commit/d22f09d5595a221eae9a86fa5e0b76e66e9332c3))
* **axir:** port direct-respond to AxIR and all five language runtimes ([b86d16d](https://github.com/ax-llm/ax/commit/b86d16dce93ca4a8afb2d2946b38bcd54e4cf127))

### Bug Fixes

* **agent:** executor must discover before declaring data unavailable ([6c72769](https://github.com/ax-llm/ax/commit/6c727693c3b781e9471f75cd6c1d0ebe7d7d4254))
* **agent:** keep memories cache breakpoint after setSignature() ([6d7286c](https://github.com/ax-llm/ax/commit/6d7286ce8ea519f5d80bb3d75e8b2c71b76a8069))
* **axir:** stop the backlog gate crashing on large diffs; order open entries by landing date ([6f85dc9](https://github.com/ax-llm/ax/commit/6f85dc9ca057331f59baaefaf370fb113e089c58))
* **examples:** repair CI type checks ([d42d379](https://github.com/ax-llm/ax/commit/d42d379d0bb722c5602d5baa726b6dfb66589ef0))

## [23.0.0](https://github.com/ax-llm/ax/compare/22.0.8...22.0.9) (2026-07-05)

### Features

* **agent:** auto-upgrade smart defaults for discovery and context fields ([c114323](https://github.com/ax-llm/ax/commit/c1143238765bd7ae85fe17678d7013f23e6f9238))
* **agent:** direct-respond — distiller respond(task, evidence) skips the executor ([8df3c3c](https://github.com/ax-llm/ax/commit/8df3c3c2b715c70ec77441453079a089cd3ea547))
* **agent:** direct-respond live eval gate — 0 false-skips, 100% skip recall on both pinned models ([30669f1](https://github.com/ax-llm/ax/commit/30669f163981dc81928cb8cb16b937c43093b5f0))
* **agent:** shape hints in evidence descriptors and context metadata ([3306475](https://github.com/ax-llm/ax/commit/3306475085414d36aee4411ad2466e08e53bef8a))
* **agent:** shared runtime session across distiller/executor phases ([2395334](https://github.com/ax-llm/ax/commit/23953349a02a5f3b43845d69dbba99033919cf75))
* **agent:** unified relevance layer with catalog-backed search and advisory hints ([6840ab3](https://github.com/ax-llm/ax/commit/6840ab390a69bdb3e0e52a35c72c26b33b994329))
* **axir:** port agent backlog to generated packages ([d22f09d](https://github.com/ax-llm/ax/commit/d22f09d5595a221eae9a86fa5e0b76e66e9332c3))
* **axir:** port direct-respond to AxIR and all five language runtimes ([b86d16d](https://github.com/ax-llm/ax/commit/b86d16dce93ca4a8afb2d2946b38bcd54e4cf127))

### Bug Fixes

* **agent:** executor must discover before declaring data unavailable ([6c72769](https://github.com/ax-llm/ax/commit/6c727693c3b781e9471f75cd6c1d0ebe7d7d4254))
* **agent:** keep memories cache breakpoint after setSignature() ([6d7286c](https://github.com/ax-llm/ax/commit/6d7286ce8ea519f5d80bb3d75e8b2c71b76a8069))
* **axir:** stop the backlog gate crashing on large diffs; order open entries by landing date ([6f85dc9](https://github.com/ax-llm/ax/commit/6f85dc9ca057331f59baaefaf370fb113e089c58))
* **examples:** repair CI type checks ([d42d379](https://github.com/ax-llm/ax/commit/d42d379d0bb722c5602d5baa726b6dfb66589ef0))

## [22.0.9](https://github.com/ax-llm/ax/compare/22.0.8...22.0.9) (2026-06-30)

### Features

* **anthropic:** add Claude Sonnet 5 support ([#558](https://github.com/ax-llm/ax/issues/558)) ([811dee8](https://github.com/ax-llm/ax/commit/811dee880ff6a52f6432812f045029ea2fbe9ba0))

### Bug Fixes

* add AxIR terms to spelling dictionary ([592b7fb](https://github.com/ax-llm/ax/commit/592b7fbe39a7acca265b5c947e4ed69bb3190ca8))

## [22.0.9](https://github.com/ax-llm/ax/compare/22.0.7...22.0.8) (2026-06-30)

### Features

* **anthropic:** add Claude Sonnet 5 support ([#558](https://github.com/ax-llm/ax/issues/558)) ([811dee8](https://github.com/ax-llm/ax/commit/811dee880ff6a52f6432812f045029ea2fbe9ba0))

### Bug Fixes

* add AxIR terms to spelling dictionary ([592b7fb](https://github.com/ax-llm/ax/commit/592b7fbe39a7acca265b5c947e4ed69bb3190ca8))

## [22.0.8](https://github.com/ax-llm/ax/compare/22.0.7...22.0.8) (2026-06-30)

### Features

* add AI SDK v7 support ([#557](https://github.com/ax-llm/ax/issues/557)) ([ec940f8](https://github.com/ax-llm/ax/commit/ec940f80b792f9e302b1319ed6215d8294ff5f4d))
* **axir:** assert balancer streaming failover + close [#556](https://github.com/ax-llm/ax/issues/556) transient-error port ([57df89b](https://github.com/ax-llm/ax/commit/57df89bc62329bb99da941964eef5d1590f7c2d5))
* **axir:** port Anthropic transient-error classification + 529 retryability + streaming-overload retry ([4f4f8c0](https://github.com/ax-llm/ax/commit/4f4f8c02528466d8215d51bb472d26f0a5140270)), closes [#556](https://github.com/ax-llm/ax/issues/556)
* **axir:** port the playbook (ACE) optimizer to all 5 generated languages ([968a906](https://github.com/ax-llm/ax/commit/968a9067352143523b28b6668370db39faf492c9))
* **dsp:** add playbook() concept that wraps the ACE optimizer ([858d55f](https://github.com/ax-llm/ax/commit/858d55f3d3f1af5ad403fe0019e4da3e7528b32a))
* restore WebLLM provider and ACE optimizer ([d536956](https://github.com/ax-llm/ax/commit/d53695673c4a837c114557bbd89f2100ed035a22))

### Bug Fixes

* **agent:** recover from empty model turns and unknown tool calls ([8a44919](https://github.com/ax-llm/ax/commit/8a44919a97a829ab800b3a73a933f6a9bdc4e00e))
* **axir:** playbook reflector/curator need field descriptions to learn live ([5173dfa](https://github.com/ax-llm/ax/commit/5173dfa1434f854ba097716c95c1691391b7cd27))
* **axir:** port agent recovery fixes to generated packages ([05a9a26](https://github.com/ax-llm/ax/commit/05a9a2653f6b08ad304d06ce00e90f8a5f782a2b))
* **axir:** regenerate ports for the ACE curator no-op filter ([7c299d6](https://github.com/ax-llm/ax/commit/7c299d6f63fe3dafcdc6c9dac012c3355170f390))
* **axir:** Rust + Go agent-API parity (AxGen-backed) + G9 public-API parity gate ([42ad3e2](https://github.com/ax-llm/ax/commit/42ad3e2a75c719c919238368fb9b11f7d75238e2))
* **bedrock:** read Titan embedding dimensions from config (axir-no-impact) ([#550](https://github.com/ax-llm/ax/issues/550)) ([2c37bc1](https://github.com/ax-llm/ax/commit/2c37bc1a46552fce1cad40017c579b926d5edc85))
* **dsp:** AxACE must not let undefined option values clobber defaults ([f37b44a](https://github.com/ax-llm/ax/commit/f37b44a75322be3dd53b2def7fc31f7a497006eb))
* **dsp:** drop no-op acknowledgment bullets from the ACE curator ([be3382c](https://github.com/ax-llm/ax/commit/be3382c57b308f7ee84f873e16bf6b6709219b0d))
* **gepa:** prefer an accepted evolution over the seed it ties ([#546](https://github.com/ax-llm/ax/issues/546)) ([f260976](https://github.com/ax-llm/ax/commit/f260976a83d2e1dccb7f5e4a13caac3fa243d934))

## [22.0.8](https://github.com/ax-llm/ax/compare/22.0.6...22.0.7) (2026-06-30)

### Features

* add AI SDK v7 support ([#557](https://github.com/ax-llm/ax/issues/557)) ([ec940f8](https://github.com/ax-llm/ax/commit/ec940f80b792f9e302b1319ed6215d8294ff5f4d))
* **axir:** assert balancer streaming failover + close [#556](https://github.com/ax-llm/ax/issues/556) transient-error port ([57df89b](https://github.com/ax-llm/ax/commit/57df89bc62329bb99da941964eef5d1590f7c2d5))
* **axir:** port Anthropic transient-error classification + 529 retryability + streaming-overload retry ([4f4f8c0](https://github.com/ax-llm/ax/commit/4f4f8c02528466d8215d51bb472d26f0a5140270)), closes [#556](https://github.com/ax-llm/ax/issues/556)
* **axir:** port the playbook (ACE) optimizer to all 5 generated languages ([968a906](https://github.com/ax-llm/ax/commit/968a9067352143523b28b6668370db39faf492c9))
* **dsp:** add playbook() concept that wraps the ACE optimizer ([858d55f](https://github.com/ax-llm/ax/commit/858d55f3d3f1af5ad403fe0019e4da3e7528b32a))
* restore WebLLM provider and ACE optimizer ([d536956](https://github.com/ax-llm/ax/commit/d53695673c4a837c114557bbd89f2100ed035a22))

### Bug Fixes

* **agent:** recover from empty model turns and unknown tool calls ([8a44919](https://github.com/ax-llm/ax/commit/8a44919a97a829ab800b3a73a933f6a9bdc4e00e))
* **axir:** playbook reflector/curator need field descriptions to learn live ([5173dfa](https://github.com/ax-llm/ax/commit/5173dfa1434f854ba097716c95c1691391b7cd27))
* **axir:** port agent recovery fixes to generated packages ([05a9a26](https://github.com/ax-llm/ax/commit/05a9a2653f6b08ad304d06ce00e90f8a5f782a2b))
* **axir:** regenerate ports for the ACE curator no-op filter ([7c299d6](https://github.com/ax-llm/ax/commit/7c299d6f63fe3dafcdc6c9dac012c3355170f390))
* **axir:** Rust + Go agent-API parity (AxGen-backed) + G9 public-API parity gate ([42ad3e2](https://github.com/ax-llm/ax/commit/42ad3e2a75c719c919238368fb9b11f7d75238e2))
* **bedrock:** read Titan embedding dimensions from config (axir-no-impact) ([#550](https://github.com/ax-llm/ax/issues/550)) ([2c37bc1](https://github.com/ax-llm/ax/commit/2c37bc1a46552fce1cad40017c579b926d5edc85))
* **dsp:** AxACE must not let undefined option values clobber defaults ([f37b44a](https://github.com/ax-llm/ax/commit/f37b44a75322be3dd53b2def7fc31f7a497006eb))
* **dsp:** drop no-op acknowledgment bullets from the ACE curator ([be3382c](https://github.com/ax-llm/ax/commit/be3382c57b308f7ee84f873e16bf6b6709219b0d))
* **gepa:** prefer an accepted evolution over the seed it ties ([#546](https://github.com/ax-llm/ax/issues/546)) ([f260976](https://github.com/ax-llm/ax/commit/f260976a83d2e1dccb7f5e4a13caac3fa243d934))

## [22.0.7](https://github.com/ax-llm/ax/compare/22.0.6...22.0.7) (2026-06-24)

### Features

* **axir:** productized realtime_chat WebSocket driver for the C++ port ([a11f9c7](https://github.com/ax-llm/ax/commit/a11f9c7fcbdd2399bc2af89e06c73b7c7facb0e5))
* **axir:** productized realtime_chat WebSocket driver for the Go port ([72b881c](https://github.com/ax-llm/ax/commit/72b881cd6cff1a5c6aca1c9b27ec5203a366561d))
* **axir:** productized realtime_chat WebSocket driver for the Java port ([27e23f5](https://github.com/ax-llm/ax/commit/27e23f517dbd8e63589ba07f714debffcc686b35))
* **axir:** productized realtime_chat WebSocket driver for the Python port ([faabf69](https://github.com/ax-llm/ax/commit/faabf69ebaa1f35e4cf7f3441fe504e773fa603e))
* **axir:** productized realtime_chat WebSocket driver for the Rust port ([81af022](https://github.com/ax-llm/ax/commit/81af0227fe17f303e034527399aa71cdc8718f6d))
* **axir:** support audio content parts in OpenAI-compatible chat() across ports ([9119cef](https://github.com/ax-llm/ax/commit/9119cef49109ab1f02eda990e8830adea4ef8446))
* **axir:** transparently route realtime models through chat() across ports ([ba6e38a](https://github.com/ax-llm/ax/commit/ba6e38a2de77943e7b0fd1fa781da5e273164e0a))

### Bug Fixes

* **anthropic:** retry and fail over on transient errors (overload, rate limits, server errors) ([#556](https://github.com/ax-llm/ax/issues/556)) ([36c7808](https://github.com/ax-llm/ax/commit/36c7808f1ecd647539da33fd19c4484ce687c0ff))
* **axir:** align OpenAI realtime session.update with the current protocol ([cfac419](https://github.com/ax-llm/ax/commit/cfac41973da31be598c5d6c9e2ef7a30a00e16c8))
* **axir:** correct Gemini Live turn + move realtime WS-URL into Core ([1fa204e](https://github.com/ax-llm/ax/commit/1fa204ed26828c6981315b8e52583f33fdb56880))
* **axir:** fail codegen loud when a generated Python module lacks a helper def ([7566c74](https://github.com/ax-llm/ax/commit/7566c7470f26b2441440c2cc3ccb6e7400f75d41))
* **axir:** honor base_url for Rust audio transcribe()/speak() ([ba4ea67](https://github.com/ax-llm/ax/commit/ba4ea675d577a4ad7849b2b051a921579e7091b5))
* **axir:** make MCP Streamable HTTP transport SSE-aware in all 5 ports ([ed37627](https://github.com/ax-llm/ax/commit/ed3762769cf617193545d53d64fcabfb6b13075e))

## [22.0.7](https://github.com/ax-llm/ax/compare/22.0.5...22.0.6) (2026-06-24)

### Features

* **axir:** productized realtime_chat WebSocket driver for the C++ port ([a11f9c7](https://github.com/ax-llm/ax/commit/a11f9c7fcbdd2399bc2af89e06c73b7c7facb0e5))
* **axir:** productized realtime_chat WebSocket driver for the Go port ([72b881c](https://github.com/ax-llm/ax/commit/72b881cd6cff1a5c6aca1c9b27ec5203a366561d))
* **axir:** productized realtime_chat WebSocket driver for the Java port ([27e23f5](https://github.com/ax-llm/ax/commit/27e23f517dbd8e63589ba07f714debffcc686b35))
* **axir:** productized realtime_chat WebSocket driver for the Python port ([faabf69](https://github.com/ax-llm/ax/commit/faabf69ebaa1f35e4cf7f3441fe504e773fa603e))
* **axir:** productized realtime_chat WebSocket driver for the Rust port ([81af022](https://github.com/ax-llm/ax/commit/81af0227fe17f303e034527399aa71cdc8718f6d))
* **axir:** support audio content parts in OpenAI-compatible chat() across ports ([9119cef](https://github.com/ax-llm/ax/commit/9119cef49109ab1f02eda990e8830adea4ef8446))
* **axir:** transparently route realtime models through chat() across ports ([ba6e38a](https://github.com/ax-llm/ax/commit/ba6e38a2de77943e7b0fd1fa781da5e273164e0a))

### Bug Fixes

* **anthropic:** retry and fail over on transient errors (overload, rate limits, server errors) ([#556](https://github.com/ax-llm/ax/issues/556)) ([36c7808](https://github.com/ax-llm/ax/commit/36c7808f1ecd647539da33fd19c4484ce687c0ff))
* **axir:** align OpenAI realtime session.update with the current protocol ([cfac419](https://github.com/ax-llm/ax/commit/cfac41973da31be598c5d6c9e2ef7a30a00e16c8))
* **axir:** correct Gemini Live turn + move realtime WS-URL into Core ([1fa204e](https://github.com/ax-llm/ax/commit/1fa204ed26828c6981315b8e52583f33fdb56880))
* **axir:** fail codegen loud when a generated Python module lacks a helper def ([7566c74](https://github.com/ax-llm/ax/commit/7566c7470f26b2441440c2cc3ccb6e7400f75d41))
* **axir:** honor base_url for Rust audio transcribe()/speak() ([ba4ea67](https://github.com/ax-llm/ax/commit/ba4ea675d577a4ad7849b2b051a921579e7091b5))
* **axir:** make MCP Streamable HTTP transport SSE-aware in all 5 ports ([ed37627](https://github.com/ax-llm/ax/commit/ed3762769cf617193545d53d64fcabfb6b13075e))

## [22.0.6](https://github.com/ax-llm/ax/compare/22.0.5...22.0.6) (2026-06-21)

### Bug Fixes

* **axir:** handle binary speak()/TTS responses across the non-TS ports ([5068c65](https://github.com/ax-llm/ax/commit/5068c65efda7558590fc42f188c3fa63648f44d2))
* **axir:** implement multipart/form-data in the non-TS port HTTP layers ([57009ce](https://github.com/ax-llm/ax/commit/57009ceeeabfa4a2e9bc83e955c4cf85042d45d6))
* **axir:** populate freeform json[] output fields in the language ports ([bd3a4eb](https://github.com/ax-llm/ax/commit/bd3a4ebacb3e5471cddabe013b72460882905a3d))
* **axir:** recurse into nested object/object[] flexible-json output leaves ([aa1e64a](https://github.com/ax-llm/ax/commit/aa1e64a51f1d0cc89969971a3cc41bffb3982c32))

## [22.0.6](https://github.com/ax-llm/ax/compare/22.0.4...22.0.5) (2026-06-21)

### Bug Fixes

* **axir:** handle binary speak()/TTS responses across the non-TS ports ([5068c65](https://github.com/ax-llm/ax/commit/5068c65efda7558590fc42f188c3fa63648f44d2))
* **axir:** implement multipart/form-data in the non-TS port HTTP layers ([57009ce](https://github.com/ax-llm/ax/commit/57009ceeeabfa4a2e9bc83e955c4cf85042d45d6))
* **axir:** populate freeform json[] output fields in the language ports ([bd3a4eb](https://github.com/ax-llm/ax/commit/bd3a4ebacb3e5471cddabe013b72460882905a3d))
* **axir:** recurse into nested object/object[] flexible-json output leaves ([aa1e64a](https://github.com/ax-llm/ax/commit/aa1e64a51f1d0cc89969971a3cc41bffb3982c32))

## [22.0.5](https://github.com/ax-llm/ax/compare/22.0.4...22.0.5) (2026-06-20)

### Bug Fixes

* **maven:** bump central-publishing-maven-plugin 0.7.0 -> 0.11.0 ([#554](https://github.com/ax-llm/ax/issues/554)) ([2e0b667](https://github.com/ax-llm/ax/commit/2e0b667832554d3f299244d421c41ccfd1f945f8))

## [22.0.5](https://github.com/ax-llm/ax/compare/22.0.3...22.0.4) (2026-06-20)

### Bug Fixes

* **maven:** bump central-publishing-maven-plugin 0.7.0 -> 0.11.0 ([#554](https://github.com/ax-llm/ax/issues/554)) ([2e0b667](https://github.com/ax-llm/ax/commit/2e0b667832554d3f299244d421c41ccfd1f945f8))

## [22.0.4](https://github.com/ax-llm/ax/compare/22.0.3...22.0.4) (2026-06-20)

## [22.0.4](https://github.com/ax-llm/ax/compare/22.0.2...22.0.3) (2026-06-20)

## [22.0.3](https://github.com/ax-llm/ax/compare/22.0.2...22.0.3) (2026-06-08)

## [22.0.3](https://github.com/ax-llm/ax/compare/22.0.1...22.0.2) (2026-06-08)

## [22.0.2](https://github.com/ax-llm/ax/compare/22.0.1...22.0.2) (2026-06-05)

## [22.0.2](https://github.com/ax-llm/ax/compare/22.0.0...22.0.1) (2026-06-05)

## [22.0.1](https://github.com/ax-llm/ax/compare/22.0.0...22.0.1) (2026-06-05)

### Bug Fixes

* **openai:** correct stale per-model prices in OpenAI info table ([#525](https://github.com/ax-llm/ax/issues/525)) ([c85eceb](https://github.com/ax-llm/ax/commit/c85eceb058894e702d9b42ecec97cd994a60f03e))

## [22.0.1](https://github.com/ax-llm/ax/compare/21.0.14...22.0.0) (2026-06-05)

### Bug Fixes

* **openai:** correct stale per-model prices in OpenAI info table ([#525](https://github.com/ax-llm/ax/issues/525)) ([c85eceb](https://github.com/ax-llm/ax/commit/c85eceb058894e702d9b42ecec97cd994a60f03e))

## [22.0.0](https://github.com/ax-llm/ax/compare/21.0.14...22.0.0) (2026-06-04)

### Bug Fixes

* type fix ([a5a0cc6](https://github.com/ax-llm/ax/commit/a5a0cc65dfe36ee385bc08b658d796846cd496c4))

## [22.0.0](https://github.com/ax-llm/ax/compare/21.0.13...21.0.14) (2026-06-04)

### Bug Fixes

* type fix ([a5a0cc6](https://github.com/ax-llm/ax/commit/a5a0cc65dfe36ee385bc08b658d796846cd496c4))

## [21.0.14](https://github.com/ax-llm/ax/compare/21.0.13...21.0.14) (2026-05-25)

## [21.0.14](https://github.com/ax-llm/ax/compare/21.0.12...21.0.13) (2026-05-25)

## [21.0.13](https://github.com/ax-llm/ax/compare/21.0.12...21.0.13) (2026-05-24)

## [21.0.13](https://github.com/ax-llm/ax/compare/21.0.11...21.0.12) (2026-05-24)

## [21.0.12](https://github.com/ax-llm/ax/compare/21.0.11...21.0.12) (2026-05-22)

## [21.0.12](https://github.com/ax-llm/ax/compare/21.0.10...21.0.11) (2026-05-22)

## [21.0.11](https://github.com/ax-llm/ax/compare/21.0.10...21.0.11) (2026-05-21)

## [21.0.11](https://github.com/ax-llm/ax/compare/21.0.9...21.0.10) (2026-05-21)

## [21.0.10](https://github.com/ax-llm/ax/compare/21.0.9...21.0.10) (2026-05-21)

## [21.0.10](https://github.com/ax-llm/ax/compare/21.0.8...21.0.9) (2026-05-21)

## [21.0.9](https://github.com/ax-llm/ax/compare/21.0.8...21.0.9) (2026-05-19)

## [21.0.9](https://github.com/ax-llm/ax/compare/21.0.6...21.0.8) (2026-05-19)

## [21.0.8](https://github.com/ax-llm/ax/compare/21.0.6...21.0.8) (2026-05-17)

## [21.0.8](https://github.com/ax-llm/ax/compare/21.0.6...21.0.6) (2026-05-17)

## [21.0.7](https://github.com/ax-llm/ax/compare/21.0.6...21.0.6) (2026-05-17)

## [21.0.6](https://github.com/ax-llm/ax/compare/21.0.4...21.0.5) (2026-05-16)

### Features

* improve ax agent context management ([7b974ad](https://github.com/ax-llm/ax/commit/7b974ade805c42d70b8b94a238f8736340ad984b))

### Bug Fixes

* package fixes ([e7e260b](https://github.com/ax-llm/ax/commit/e7e260b31716e51da04d52fc33554bd12b12cea9))

## [21.0.5](https://github.com/ax-llm/ax/compare/21.0.4...21.0.5) (2026-05-15)

### Features

* **ai:** add new models, xhigh reasoning effort, and Anthropic structured output fix ([ec008b7](https://github.com/ax-llm/ax/commit/ec008b772ec12ace026a453a11f5af1e23c6a9ec))

### Bug Fixes

* **ai:** record streaming token usage as deltas, not cumulative ([#516](https://github.com/ax-llm/ax/issues/516)) ([4f7f417](https://github.com/ax-llm/ax/commit/4f7f417860d18d051f458579903701e1fe2635c4))
* **anthropic:** emit cache_control on content blocks, not envelopes ([#517](https://github.com/ax-llm/ax/issues/517)) ([c12a3a8](https://github.com/ax-llm/ax/commit/c12a3a8374bcd8c626dc312cbd3c8a18841b6d4d))

## [21.0.5](///compare/21.0.3...21.0.4) (2026-05-15)

### Features

* **ai:** add new models, xhigh reasoning effort, and Anthropic structured output fix ec008b7

### Bug Fixes

* **ai:** record streaming token usage as deltas, not cumulative ([#516](undefined/undefined/undefined/issues/516)) 4f7f417
* **anthropic:** emit cache_control on content blocks, not envelopes ([#517](undefined/undefined/undefined/issues/517)) c12a3a8
## [21.0.4](///compare/21.0.3...21.0.4) (2026-05-14)

## [21.0.4](///compare/21.0.2...21.0.3) (2026-05-14)
## [21.0.3](///compare/21.0.2...21.0.3) (2026-05-13)

## [21.0.3](///compare/21.0.1...21.0.2) (2026-05-13)
## [21.0.2](///compare/21.0.1...21.0.2) (2026-05-12)

### Bug Fixes

* **ai:** expose includeRequestBodyInErrors on AxAIServiceOptions ([#514](undefined/undefined/undefined/issues/514)) a22531c

## [21.0.2](///compare/21.0.0...21.0.1) (2026-05-12)

### Bug Fixes

* **ai:** expose includeRequestBodyInErrors on AxAIServiceOptions ([#514](undefined/undefined/undefined/issues/514)) a22531c
## [21.0.1](///compare/21.0.0...21.0.1) (2026-05-12)

## [21.0.1](///compare/20.0.2...21.0.0) (2026-05-12)
## [21.0.0](///compare/20.0.2...21.0.0) (2026-05-09)

### Features

* **agent:** pass alreadyLoaded snapshot to onMemoriesSearch 69ae7d2
* **agent:** unify child-agent registration through functions array 689c0ba

### Bug Fixes

* **skill:** drop false claim that forward() exposes memory results e8f5686

## [21.0.0](///compare/20.0.1...20.0.2) (2026-05-09)

### Features

* **agent:** pass alreadyLoaded snapshot to onMemoriesSearch 69ae7d2
* **agent:** unify child-agent registration through functions array 689c0ba

### Bug Fixes

* **skill:** drop false claim that forward() exposes memory results e8f5686
## [20.0.2](///compare/20.0.1...20.0.2) (2026-05-08)

### Bug Fixes

* **examples:** remove deleted recursionOptions.maxDepth, fix functions shape a1b65c8
* **google-gemini:** correct Vertex cachedContents URL and model resource ([#513](undefined/undefined/undefined/issues/513)) f2c39e5

## [20.0.2](///compare/20.0.0...20.0.1) (2026-05-08)

### Bug Fixes

* **examples:** remove deleted recursionOptions.maxDepth, fix functions shape a1b65c8
* **google-gemini:** correct Vertex cachedContents URL and model resource ([#513](undefined/undefined/undefined/issues/513)) f2c39e5
## [20.0.1](///compare/20.0.0...20.0.1) (2026-04-30)

### Bug Fixes

* **docs:** remove deleted llmQueryPromptMode field; add typecheck to CI 947fcdf
* **sig:** avoid structuredClone on Zod-backed fields, expose AxSignatureConfig overloads ([#512](undefined/undefined/undefined/issues/512)) 0222938

## [20.0.1](///compare/19.0.45...20.0.0) (2026-04-30)

### Bug Fixes

* **docs:** remove deleted llmQueryPromptMode field; add typecheck to CI 947fcdf
* **sig:** avoid structuredClone on Zod-backed fields, expose AxSignatureConfig overloads ([#512](undefined/undefined/undefined/issues/512)) 0222938
## [20.0.0](///compare/19.0.45...20.0.0) (2026-04-25)

### Features

* **agent:** add contextOptions to independently bound the ctx distillation stage 7e77158
* **agent:** drop llmQuery advanced mode, simplify RLM actor prompts 1f2d8a1
* **agent:** Stage 2+3 — split RLM actor templates and coordinator AxAgent 68cdff3

### Bug Fixes

* **gemini:** default Vertex Gemini to v1 and harden streaming ([#511](undefined/undefined/undefined/issues/511)) 8ee4c3e

### Performance Improvements

* **agent:** shrink RLM actor system prompt by ~480 chars ce46475

## [20.0.0](///compare/19.0.44...19.0.45) (2026-04-25)

### Features

* **agent:** add contextOptions to independently bound the ctx distillation stage 7e77158
* **agent:** drop llmQuery advanced mode, simplify RLM actor prompts 1f2d8a1
* **agent:** Stage 2+3 — split RLM actor templates and coordinator AxAgent 68cdff3

### Bug Fixes

* **gemini:** default Vertex Gemini to v1 and harden streaming ([#511](undefined/undefined/undefined/issues/511)) 8ee4c3e

### Performance Improvements

* **agent:** shrink RLM actor system prompt by ~480 chars ce46475
## [19.0.45](///compare/19.0.44...19.0.45) (2026-04-15)

### Features

* node thread worker security upgrades 4a29618
* support for zod / standard-schema/spec 82583ee

## [19.0.45](///compare/19.0.43...19.0.44) (2026-04-15)

### Features

* node thread worker security upgrades 4a29618
* support for zod / standard-schema/spec 82583ee

### Bug Fixes

* **metrics:** use shared model name normalization for cost and config lookups ([#509](undefined/undefined/undefined/issues/509)) 5e885af

## [19.0.44](///compare/19.0.43...19.0.44) (2026-04-13)

### Bug Fixes

* **metrics:** use shared model name normalization for cost and config lookups ([#509](undefined/undefined/undefined/issues/509)) 5e885af4

## [19.0.43](///compare/19.0.42...19.0.43) (2026-04-10)

### Bug Fixes

* **metrics:** accurate estimated cost metric for all request types ([#508](undefined/undefined/undefined/issues/508)) 07f2ba75
* **agent:** extract code from anywhere in javascriptCode field ([#507](undefined/undefined/undefined/issues/507)) 2894bcd0
* fix ollama thinking ([#506](undefined/undefined/undefined/issues/506)) b1fcdf32

## [19.0.42](///compare/19.0.40...19.0.41) (2026-04-07)

### Features

* add GPT-5.4 models + fix: pass chatReqUpdater through Azure OpenAI ([#505](undefined/undefined/undefined/issues/505)) 6cef135

### Bug Fixes

* various fixes d12a683
* various fixes 5d257d5
## [19.0.41](///compare/19.0.40...19.0.41) (2026-04-01)

## [19.0.41](///compare/19.0.39...19.0.40) (2026-04-01)
## [19.0.40](///compare/19.0.39...19.0.40) (2026-04-01)

## [19.0.40](///compare/19.0.38...19.0.39) (2026-04-01)
## [19.0.39](///compare/19.0.38...19.0.39) (2026-04-01)

### Bug Fixes

* gemini 3.1 pro vertex fixes 979383d

## [19.0.39](///compare/19.0.37...19.0.38) (2026-04-01)

### Bug Fixes

* gemini 3.1 pro vertex fixes 979383d
## [19.0.38](///compare/19.0.37...19.0.38) (2026-03-29)

### Features

* chat logs for training data 874e38f

## [19.0.38](///compare/19.0.36...19.0.37) (2026-03-29)

### Features

* chat logs for training data 874e38f
## [19.0.37](///compare/19.0.36...19.0.37) (2026-03-27)

### Features

* **dsp:** add customTemplate option to AxGen ([#499](undefined/undefined/undefined/issues/499)) 63e496e, closes #469 #493
* refresh system prompt <available_functions> after ctx.addFunctions() ([#501](undefined/undefined/undefined/issues/501)) 6d8517c, closes #500

### Bug Fixes

* preserve thought_signature in Gemini 3 context cache paths ([#502](undefined/undefined/undefined/issues/502)) 31e2f95
* various fixes f50828c

## [19.0.37](///compare/19.0.35...19.0.36) (2026-03-27)

### Features

* **dsp:** add customTemplate option to AxGen ([#499](undefined/undefined/undefined/issues/499)) 63e496e, closes #469 #493
* refresh system prompt <available_functions> after ctx.addFunctions() ([#501](undefined/undefined/undefined/issues/501)) 6d8517c, closes #500

### Bug Fixes

* preserve thought_signature in Gemini 3 context cache paths ([#502](undefined/undefined/undefined/issues/502)) 31e2f95
* various fixes f50828c
## [19.0.36](///compare/19.0.35...19.0.36) (2026-03-27)

### Bug Fixes

* various fixes 05cbc64

## [19.0.36](///compare/19.0.34...19.0.35) (2026-03-27)

### Bug Fixes

* various fixes 05cbc64
## [19.0.35](///compare/19.0.34...19.0.35) (2026-03-26)

### Bug Fixes

* handle read-only global properties in Deno worker scope f2ae6a8

## [19.0.35](///compare/19.0.33...19.0.34) (2026-03-26)

### Bug Fixes

* handle read-only global properties in Deno worker scope f2ae6a8
## [19.0.34](///compare/19.0.33...19.0.34) (2026-03-26)

### Features

* add agentStatusCallback and fix final() contract in AxAgent RLM 921357f
* add stop() and success()/failed() to AxAgentCompletionProtocol 375e391

## [19.0.34](///compare/19.0.32...19.0.33) (2026-03-26)

### Features

* add agentStatusCallback and fix final() contract in AxAgent RLM 921357f
* add stop() and success()/failed() to AxAgentCompletionProtocol 375e391
## [19.0.33](///compare/19.0.32...19.0.33) (2026-03-24)

### Bug Fixes

* handle DataCloneError in JS runtime worker message passing 8f54922

## [19.0.33](///compare/19.0.31...19.0.32) (2026-03-24)

### Bug Fixes

* handle DataCloneError in JS runtime worker message passing 8f54922
## [19.0.32](///compare/19.0.31...19.0.32) (2026-03-24)

### Features

* improvements to the live runtime state system 0ed618d

### Bug Fixes

* various rlm runtime fixes 929939e

## [19.0.32](///compare/19.0.30...19.0.31) (2026-03-24)

### Features

* improvements to the live runtime state system 0ed618d

### Bug Fixes

* various rlm runtime fixes 929939e
## [19.0.31](///compare/19.0.30...19.0.31) (2026-03-23)

### Bug Fixes

* Bubble up AxAgentClarificationError instead of logging in actorLog 7eb3739
* test failures c8e5cae

## [19.0.31](///compare/19.0.29...19.0.30) (2026-03-23)

### Bug Fixes

* Bubble up AxAgentClarificationError instead of logging in actorLog 7eb3739
* test failures c8e5cae
## [19.0.30](///compare/19.0.29...19.0.30) (2026-03-23)

## [19.0.30](///compare/19.0.28...19.0.29) (2026-03-23)
## [19.0.29](///compare/19.0.28...19.0.29) (2026-03-22)

## [19.0.29](///compare/19.0.27...19.0.28) (2026-03-22)
## [19.0.28](///compare/19.0.27...19.0.28) (2026-03-22)

## [19.0.28](///compare/19.0.26...19.0.27) (2026-03-22)
## [19.0.27](///compare/19.0.26...19.0.27) (2026-03-22)

## [19.0.27](///compare/19.0.25...19.0.26) (2026-03-22)
## [19.0.26](///compare/19.0.25...19.0.26) (2026-03-21)

## [19.0.26](///compare/19.0.24...19.0.25) (2026-03-21)
## [19.0.25](///compare/19.0.24...19.0.25) (2026-03-20)

## [19.0.25](///compare/19.0.23...19.0.24) (2026-03-20)
## [19.0.24](///compare/19.0.23...19.0.24) (2026-03-19)

### Bug Fixes

* agent refactor and other fixes 2018ddc

## [19.0.24](///compare/19.0.22...19.0.23) (2026-03-19)

### Bug Fixes

* agent refactor and other fixes 2018ddc
## [19.0.23](///compare/19.0.22...19.0.23) (2026-03-19)

### Features

* automatic model upgrade in axagent d841ed6

## [19.0.23](///compare/19.0.21...19.0.22) (2026-03-19)

### Features

* automatic model upgrade in axagent d841ed6
## [19.0.22](///compare/19.0.21...19.0.22) (2026-03-18)

### Features

* gepa optimizer for axagent and other features 12e0644

## [19.0.22](///compare/19.0.20...19.0.21) (2026-03-18)

### Features

* gepa optimizer for axagent and other features 12e0644
## [19.0.21](///compare/19.0.20...19.0.21) (2026-03-18)

### Features

* redesign of axagent advanced mode (true recursion) e8c075e

## [19.0.21](///compare/19.0.19...19.0.20) (2026-03-18)

### Features

* redesign of axagent advanced mode (true recursion) e8c075e
## [19.0.20](///compare/19.0.19...19.0.20) (2026-03-17)

### Features

* better agent prompt, more contex policy presets and new callbacks 7a36501

## [19.0.20](///compare/19.0.18...19.0.19) (2026-03-17)

### Features

* better agent prompt, more contex policy presets and new callbacks 7a36501
## [19.0.19](///compare/19.0.18...19.0.19) (2026-03-17)

### Bug Fixes

* deno webworker fixes b4f9538

## [19.0.19](///compare/19.0.17...19.0.18) (2026-03-17)

### Bug Fixes

* deno webworker fixes b4f9538
## [19.0.18](///compare/19.0.17...19.0.18) (2026-03-17)

### Features

* state management and gepa optimization for axagent 48fb04b

## [19.0.18](///compare/19.0.16...19.0.17) (2026-03-17)

### Features

* state management and gepa optimization for axagent 48fb04b
## [19.0.17](///compare/19.0.16...19.0.17) (2026-03-15)

### Features

* major docs cleanup and nw website cc9adca
* massive improvements to axagent context policy 4b9772f

## [19.0.17](///compare/19.0.15...19.0.16) (2026-03-15)

### Features

* major docs cleanup and nw website cc9adca
* massive improvements to axagent context policy 4b9772f
## [19.0.16](///compare/19.0.15...19.0.16) (2026-03-11)

### Features

* axagent test harness 413b590

### Bug Fixes

* build fix 617a48b

## [19.0.16](///compare/19.0.14...19.0.15) (2026-03-11)

### Features

* axagent test harness 413b590

### Bug Fixes

* build fix 617a48b
## [19.0.15](///compare/19.0.14...19.0.15) (2026-03-09)

## [19.0.15](///compare/19.0.13...19.0.14) (2026-03-09)
## [19.0.14](///compare/19.0.13...19.0.14) (2026-03-09)

### Bug Fixes

* make llm use batch functions a5d694e
* optimize discovery prompts for axagent 8304a63

## [19.0.14](///compare/19.0.12...19.0.13) (2026-03-09)

### Bug Fixes

* make llm use batch functions a5d694e
* optimize discovery prompts for axagent 8304a63
## [19.0.13](///compare/19.0.12...19.0.13) (2026-03-07)

### Features

* implement patchGlobals method for AxCodeSession and update related functionality ef03ceb

## [19.0.13](///compare/19.0.11...19.0.12) (2026-03-07)

### Features

* implement patchGlobals method for AxCodeSession and update related functionality ef03ceb
## [19.0.12](///compare/19.0.11...19.0.12) (2026-03-06)

### Features

* add inputUpdateCallback for dynamic input updates during actor turns b233e2f
* add RLM Discovery example with writing coach and analytics tools 9f5ec0d

### Bug Fixes

* update model names and costs for Google Gemini configurations 48b3235

## [19.0.12](///compare/19.0.10...19.0.11) (2026-03-06)

### Features

* add inputUpdateCallback for dynamic input updates during actor turns b233e2f
* add RLM Discovery example with writing coach and analytics tools 9f5ec0d

### Bug Fixes

* update model names and costs for Google Gemini configurations 48b3235
## [19.0.11](///compare/19.0.10...19.0.11) (2026-03-01)

### Features

* add local field support to keep shared fields available in parent agents e84014b

### Bug Fixes

* don't throw on bare object schemas in Anthropic tool parameters ([#494](undefined/undefined/undefined/issues/494)) c7a4ecc
* update schema validation to allow arbitrary JSON objects in structured outputs 77c4583

## [19.0.11](///compare/19.0.9...19.0.10) (2026-03-01)

### Features

* add local field support to keep shared fields available in parent agents e84014b

### Bug Fixes

* don't throw on bare object schemas in Anthropic tool parameters ([#494](undefined/undefined/undefined/issues/494)) c7a4ecc
* update schema validation to allow arbitrary JSON objects in structured outputs 77c4583
## [19.0.10](///compare/19.0.9...19.0.10) (2026-02-27)

### Features

* implement session auto-recovery after timeout and improve error handling 7f76d94

## [19.0.10](///compare/19.0.8...19.0.9) (2026-02-27)

### Features

* implement session auto-recovery after timeout and improve error handling 7f76d94
## [19.0.9](///compare/19.0.8...19.0.9) (2026-02-27)

### Features

* enhance error handling by providing focused source context for runtime errors 7b3e5ee

## [19.0.9](///compare/19.0.7...19.0.8) (2026-02-27)

### Features

* enhance error handling by providing focused source context for runtime errors 7b3e5ee
## [19.0.8](///compare/19.0.7...19.0.8) (2026-02-26)

### Features

* enhance error formatting and template rendering 1dc59ae

## [19.0.8](///compare/19.0.6...19.0.7) (2026-02-26)

### Features

* enhance error formatting and template rendering 1dc59ae

## [19.0.7](///compare/19.0.5...19.0.6) (2026-02-26)
## [19.0.6](///compare/19.0.5...19.0.6) (2026-02-26)

### Bug Fixes

* build fix 7286042

## [19.0.6](///compare/19.0.4...19.0.5) (2026-02-26)

### Bug Fixes

* build fix 7286042
## [19.0.5](///compare/19.0.4...19.0.5) (2026-02-26)

### Features

* enhance context field handling and improve type normalization in RLM bdd2ccd

## [19.0.5](///compare/19.0.3...19.0.4) (2026-02-26)

### Features

* enhance context field handling and improve type normalization in RLM bdd2ccd
## [19.0.4](///compare/19.0.3...19.0.4) (2026-02-26)

## [19.0.4](///compare/19.0.2...19.0.3) (2026-02-26)
## [19.0.3](///compare/19.0.2...19.0.3) (2026-02-26)

## [19.0.3](///compare/19.0.1...19.0.2) (2026-02-26)
## [19.0.2](///compare/19.0.1...19.0.2) (2026-02-25)

### Features

* add self-registration prevention for child agents and update documentation references 74f9c14

## [19.0.2](///compare/19.0.0...19.0.1) (2026-02-25)

### Features

* add self-registration prevention for child agents and update documentation references 74f9c14
## [19.0.1](///compare/19.0.0...19.0.1) (2026-02-25)

### Features

* update agent function structure to use object notation for functions and agents 399e454

## [19.0.1](///compare/18.0.14...19.0.0) (2026-02-25)

### Features

* update agent function structure to use object notation for functions and agents 399e454
## [19.0.0](///compare/18.0.14...19.0.0) (2026-02-25)

## [19.0.0](///compare/18.0.13...18.0.14) (2026-02-25)

### Features

* enhance AxAgent with agent function management and sharing capabilities 9ab332b

## [18.0.14](///compare/18.0.12...18.0.13) (2026-02-25)

### Features

* enhance AxAgent with agent function management and sharing capabilities 9ab332b
## [18.0.13](///compare/18.0.12...18.0.13) (2026-02-24)

### Features

* Add support for shared fields and agents in AxAgent, enhancing agent hierarchy data passing e541397

## [18.0.13](///compare/18.0.11...18.0.12) (2026-02-24)

### Features

* Add ai parameter to wrapFunction and related methods in AxAgent for enhanced functionality 0e59c96
* Add support for shared fields and agents in AxAgent, enhancing agent hierarchy data passing e541397

## [18.0.12](///compare/18.0.10...18.0.11) (2026-02-24)

### Features

* Add ai parameter to wrapFunction and related methods in AxAgent for enhanced functionality 0e59c96
## [18.0.11](///compare/18.0.10...18.0.11) (2026-02-24)

### Features

* Enhance shared fields handling in AxAgent and add new tests for parameter scoping f8002bc

## [18.0.11](///compare/18.0.9...18.0.10) (2026-02-24)

### Features

* Enhance shared fields handling in AxAgent and add new tests for parameter scoping f8002bc
## [18.0.10](///compare/18.0.9...18.0.10) (2026-02-24)

### Features

* Add toInputJSONSchema method and related tests for AxSignature and agent function parameters c836239

## [18.0.10](///compare/18.0.8...18.0.9) (2026-02-24)

### Features

* Add toInputJSONSchema method and related tests for AxSignature and agent function parameters c836239
## [18.0.9](///compare/18.0.8...18.0.9) (2026-02-24)

### Features

* Add support for shared fields in AxAgent and context management 59d7604
* Enhance context management with updated tombstoning options and new example 09a9c25
* Implement semantic context management in AxAgent 899540b

## [18.0.9](///compare/18.0.7...18.0.8) (2026-02-24)

### Features

* Add support for shared fields in AxAgent and context management 59d7604
* Enhance context management with updated tombstoning options and new example 09a9c25
* Implement semantic context management in AxAgent 899540b
* **runtime:** add consecutive execution error cutoff and enhance error handling in AxJSRuntime f8c06fa

## [18.0.8](///compare/18.0.6...18.0.7) (2026-02-23)

### Features

* **runtime:** add consecutive execution error cutoff and enhance error handling in AxJSRuntime f8c06fa
## [18.0.7](///compare/18.0.6...18.0.7) (2026-02-22)

### Features

* **worker:** add tests for variable persistence across async calls and enhance axWorkerRuntime with top-level declaration extraction a2ba6b3

## [18.0.7](///compare/18.0.5...18.0.6) (2026-02-22)

### Features

* **worker:** add tests for variable persistence across async calls and enhance axWorkerRuntime with top-level declaration extraction a2ba6b3
## [18.0.6](///compare/18.0.5...18.0.6) (2026-02-21)

### Features

* **worker:** enhance axWorkerRuntime and getWorkerSource with improved serialization handling and bundler polyfills 51a9994

### Bug Fixes

* **worker:** use bundler-safe require access in serialized runtime 4c0e127

## [18.0.6](///compare/18.0.4...18.0.5) (2026-02-21)

### Features

* **worker:** enhance axWorkerRuntime and getWorkerSource with improved serialization handling and bundler polyfills 51a9994
* **worker:** implement axWorkerRuntime for improved worker source management 9e99e48

### Bug Fixes

* **worker:** use bundler-safe require access in serialized runtime 4c0e127

## [18.0.5](///compare/18.0.3...18.0.4) (2026-02-21)

### Features

* **worker:** implement axWorkerRuntime for improved worker source management 9e99e48
## [18.0.4](///compare/18.0.3...18.0.4) (2026-02-20)

### Features

* Implement getUsageInstructions method in AxCodeRuntime and update related usages across multiple files for consistency 7f2dfcd

### Bug Fixes

* Migrate from nested `rlm` object to top-level properties for context fields, runtime, and other options across multiple agents and examples. Update documentation and examples to reflect the new structure, ensuring clarity in agent definitions and improving consistency in code organization. 3c55e1c

## [18.0.4](///compare/18.0.2...18.0.3) (2026-02-20)

### Features

* Enhance AxAgent with recursion options and action description logging 908303d
* Implement getUsageInstructions method in AxCodeRuntime and update related usages across multiple files for consistency 7f2dfcd

### Bug Fixes

* Migrate from nested `rlm` object to top-level properties for context fields, runtime, and other options across multiple agents and examples. Update documentation and examples to reflect the new structure, ensuring clarity in agent definitions and improving consistency in code organization. 3c55e1c

## [18.0.3](///compare/18.0.1...18.0.2) (2026-02-20)

### Features

* Enhance AxAgent with recursion options and action description logging 908303d
## [18.0.2](///compare/18.0.1...18.0.2) (2026-02-19)

### Features

* Enhance AxAgent with demo validation and descriptions 462bc72

## [18.0.2](///compare/18.0.0...18.0.1) (2026-02-19)

### Features

* Enhance AxAgent with demo validation and descriptions 462bc72

## [18.0.1](///compare/17.0.11...18.0.0) (2026-02-19)
## [18.0.0](///compare/17.0.11...18.0.0) (2026-02-19)

### Features

* Redesign of AxAgent to be RLM native ddb1f17

## [18.0.0](///compare/17.0.10...17.0.11) (2026-02-19)

### Features

* Redesign of AxAgent to be RLM native ddb1f17
## [17.0.11](///compare/17.0.10...17.0.11) (2026-02-17)

### Bug Fixes

* update AxJSRuntime usage instructions and enhance llmQuery handling in AxAgent c424489

## [17.0.11](///compare/17.0.9...17.0.10) (2026-02-17)

### Bug Fixes

* update AxJSRuntime usage instructions and enhance llmQuery handling in AxAgent c424489
## [17.0.10](///compare/17.0.9...17.0.10) (2026-02-17)

### Features

* enhance AxJSRuntime with output mode and usage instructions fe07dec

## [17.0.10](///compare/17.0.8...17.0.9) (2026-02-17)

### Features

* enhance AxJSRuntime with output mode and usage instructions fe07dec
## [17.0.9](///compare/17.0.8...17.0.9) (2026-02-17)

### Features

* new inline and function modse for axagent rlm a2b4c0f

## [17.0.9](///compare/17.0.7...17.0.8) (2026-02-17)

### Features

* new inline and function modse for axagent rlm a2b4c0f
## [17.0.8](///compare/17.0.7...17.0.8) (2026-02-16)

### Features

* improve error handling in AxJSRuntime and integration tests 799a425

## [17.0.8](///compare/17.0.6...17.0.7) (2026-02-16)

### Features

* improve error handling in AxJSRuntime and integration tests 799a425
## [17.0.7](///compare/17.0.6...17.0.7) (2026-02-16)

### Features

* enhance error handling with data preservation in AxJSRuntime 272a8ee

## [17.0.7](///compare/17.0.5...17.0.6) (2026-02-16)

### Features

* enhance error handling with data preservation in AxJSRuntime 272a8ee
## [17.0.6](///compare/17.0.5...17.0.6) (2026-02-16)

### Features

* enhance error handling in AxJSRuntime ed939cf

## [17.0.6](///compare/17.0.4...17.0.5) (2026-02-16)

### Features

* enhance error handling in AxJSRuntime ed939cf
## [17.0.5](///compare/17.0.4...17.0.5) (2026-02-16)

### Features

* enhance RLM session management and error handling 77493d5

## [17.0.5](///compare/17.0.3...17.0.4) (2026-02-16)

### Features

* enhance RLM session management and error handling 77493d5
## [17.0.4](///compare/17.0.3...17.0.4) (2026-02-16)

### Features

* implement RLM session recreation and error handling 2158092

## [17.0.4](///compare/17.0.2...17.0.3) (2026-02-16)

### Features

* implement RLM session recreation and error handling 2158092
## [17.0.3](///compare/17.0.2...17.0.3) (2026-02-16)

## [17.0.3](///compare/17.0.1...17.0.2) (2026-02-16)
## [17.0.2](///compare/17.0.1...17.0.2) (2026-02-15)

### Features

* rename AxCodeInterpreter to AxCodeRuntime d9b5e9a

## [17.0.2](///compare/17.0.0...17.0.1) (2026-02-15)

### Features

* rename AxCodeInterpreter to AxCodeRuntime d9b5e9a
## [17.0.1](///compare/17.0.0...17.0.1) (2026-02-15)

### Bug Fixes

* make RLM interpreter returns less brittle 6d0b314

## [17.0.1](///compare/16.1.12...17.0.0) (2026-02-15)

### Bug Fixes

* make RLM interpreter returns less brittle 6d0b314
## [17.0.0](///compare/16.1.12...17.0.0) (2026-02-15)

### ⚠ BREAKING CHANGES

* rename AxJSInterpreter API to AxJSRuntime

### Features

* harden stop/abort behavior across AxGen, AxAgent, and AxFlow a5c7f9b
* rename AxJSInterpreter API to AxJSRuntime c0a6f13
* unify JavaScript runtime interpreter across packages 9b0c0f7

## [17.0.0](///compare/16.1.11...16.1.12) (2026-02-15)

### ⚠ BREAKING CHANGES

* rename AxJSInterpreter API to AxJSRuntime

### Features

* harden stop/abort behavior across AxGen, AxAgent, and AxFlow a5c7f9b
* rename AxJSInterpreter API to AxJSRuntime c0a6f13
* unify JavaScript runtime interpreter across packages 9b0c0f7
## [16.1.12](///compare/16.1.11...16.1.12) (2026-02-14)

### Features

* add RLM support in AxAgent for long context analysis 41e3254

## [16.1.12](///compare/16.1.10...16.1.11) (2026-02-14)

### Features

* add RLM support in AxAgent for long context analysis 41e3254
## [16.1.11](///compare/16.1.10...16.1.11) (2026-02-14)

### Features

* introduce AxRLMJSInterpreter with sandbox permissions and update documentation 2f0e990

## [16.1.11](///compare/16.1.9...16.1.10) (2026-02-14)

### Features

* introduce AxRLMJSInterpreter with sandbox permissions and update documentation 2f0e990
## [16.1.10](///compare/16.1.9...16.1.10) (2026-02-12)

### Features

* enhance postbuild and postinstall scripts for skill file handling 28d260b

## [16.1.10](///compare/16.1.8...16.1.9) (2026-02-12)

### Features

* enhance postbuild and postinstall scripts for skill file handling 28d260b
## [16.1.9](///compare/16.1.8...16.1.9) (2026-02-12)

### Features

* implement abort functionality in AxAgent, AxGen, and AxFlow d450bbd

### Bug Fixes

* unify llmQuery functionality and update documentation af64cf9

## [16.1.9](///compare/16.1.7...16.1.8) (2026-02-12)

### Features

* implement abort functionality in AxAgent, AxGen, and AxFlow d450bbd

### Bug Fixes

* unify llmQuery functionality and update documentation af64cf9
## [16.1.8](///compare/16.1.7...16.1.8) (2026-02-11)

### Features

* enhance AxAgent with structured context fields and improve documentation b149463

## [16.1.8](///compare/16.1.6...16.1.7) (2026-02-11)

### Features

* enhance AxAgent with structured context fields and improve documentation b149463
## [16.1.7](///compare/16.1.6...16.1.7) (2026-02-10)

### Features

* enhance AxAIGoogleGemini tests for thinkingBudget preservation dbe1245

## [16.1.7](///compare/16.1.5...16.1.6) (2026-02-10)

### Features

* add AxAgent RLM support, self-tuning improvements, and docs updates 508ba77
* enhance AxAIGoogleGemini tests for thinkingBudget preservation dbe1245

### Bug Fixes

* correct temperature property in self-tuning schema generation 59efdb3

## [16.1.6](///compare/16.1.4...16.1.5) (2026-02-09)

### Features

* add AxAgent RLM support, self-tuning improvements, and docs updates 508ba77

### Bug Fixes

* correct temperature property in self-tuning schema generation 59efdb3
## [16.1.5](///compare/16.1.4...16.1.5) (2026-02-08)

### Bug Fixes

* remove unused @types/uuid dev dependency breaking type-checks 876e45c

## [16.1.5](///compare/16.1.2...16.1.4) (2026-02-08)

### Bug Fixes

* remove unused @types/uuid dev dependency breaking type-checks 876e45c
## [16.1.4](///compare/16.1.2...16.1.4) (2026-02-08)

### Features

* add function-call fallback for structured output on unsupported providers f3e787c
* add step context, step hooks, and self-tuning with enriched descriptions 76bddaa

### Bug Fixes

* ensure Gemini 3+ minimum temperature of 1.0 is actually applied 57c8edd
* normalize type unions in cleanSchemaForGemini for json[] compatibility ([#488](undefined/undefined/undefined/issues/488)) fdba299

## [16.1.4](///compare/16.1.2...16.1.2) (2026-02-08)

### Features

* add function-call fallback for structured output on unsupported providers f3e787c
* add step context, step hooks, and self-tuning with enriched descriptions 76bddaa

### Bug Fixes

* ensure Gemini 3+ minimum temperature of 1.0 is actually applied 57c8edd
* normalize type unions in cleanSchemaForGemini for json[] compatibility ([#488](undefined/undefined/undefined/issues/488)) fdba299

## [16.1.3](///compare/16.1.1...16.1.2) (2026-02-08)

### Features

* add function-call fallback for structured output on unsupported providers f3e787c
* add step context, step hooks, and self-tuning with enriched descriptions 76bddaa

### Bug Fixes

* ensure Gemini 3+ minimum temperature of 1.0 is actually applied 57c8edd
## [16.1.2](///compare/16.1.1...16.1.2) (2026-02-06)

### Bug Fixes

* enforce model-specific thinking params and default temp for Gemini 3+ 00b181d

## [16.1.2](///compare/16.1.0...16.1.1) (2026-02-06)

### Bug Fixes

* enforce model-specific thinking params and default temp for Gemini 3+ 00b181d
## [16.1.1](///compare/16.1.0...16.1.1) (2026-02-04)

## [16.1.1](///compare/16.0.13...16.1.0) (2026-02-04)
## [16.1.0](///compare/16.0.13...16.1.0) (2026-02-02)

### Bug Fixes

* update dependencies and enhance Gemini model handling 1b03d62

## [16.1.0](///compare/16.0.12...16.0.13) (2026-02-02)

### Bug Fixes

* update dependencies and enhance Gemini model handling 1b03d62
## [16.0.13](///compare/16.0.12...16.0.13) (2026-01-29)

### Bug Fixes

* prevent item duplication during streaming finalization [#484](undefined/undefined/undefined/issues/484) [#484](undefined/undefined/undefined/issues/484) 262fd32

## [16.0.13](///compare/16.0.11...16.0.12) (2026-01-29)

### Bug Fixes

* prevent item duplication during streaming finalization [#484](undefined/undefined/undefined/issues/484) [#484](undefined/undefined/undefined/issues/484) 262fd32
## [16.0.12](///compare/16.0.11...16.0.12) (2026-01-27)

### Features

* enhance README and CLI functionality [#482](undefined/undefined/undefined/issues/482) [#475](undefined/undefined/undefined/issues/475) 67bf283

## [16.0.12](///compare/16.0.10...16.0.11) (2026-01-27)

### Features

* enhance README and CLI functionality [#482](undefined/undefined/undefined/issues/482) [#475](undefined/undefined/undefined/issues/475) 67bf283
## [16.0.11](///compare/16.0.10...16.0.11) (2026-01-27)

### Features

* enhance JSON parsing and streaming response handling [#480](undefined/undefined/undefined/issues/480) b9e7933
* introduce AxMCPClient enhancements and new documentation fc2e2ec

## [16.0.11](///compare/16.0.9...16.0.10) (2026-01-27)

### Features

* enhance JSON parsing and streaming response handling [#480](undefined/undefined/undefined/issues/480) b9e7933
* introduce AxMCPClient enhancements and new documentation fc2e2ec
## [16.0.10](///compare/16.0.9...16.0.10) (2026-01-12)

## [16.0.10](///compare/16.0.8...16.0.9) (2026-01-12)
## [16.0.9](///compare/16.0.8...16.0.9) (2026-01-10)

## [16.0.9](///compare/16.0.7...16.0.8) (2026-01-10)
## [16.0.8](///compare/16.0.7...16.0.8) (2026-01-09)

## [16.0.8](///compare/16.0.6...16.0.7) (2026-01-09)
## [16.0.7](///compare/16.0.6...16.0.7) (2026-01-08)

## [16.0.7](///compare/16.0.5...16.0.6) (2026-01-08)
## [16.0.6](///compare/16.0.5...16.0.6) (2026-01-06)

### Bug Fixes

* use cache_control on a content block, not the content itself ([#479](undefined/undefined/undefined/issues/479)) 1542957

## [16.0.6](///compare/16.0.5...16.0.6) (2026-01-06)

### Bug Fixes

* use cache_control on a content block, not the content itself 1542957

## [16.0.5](///compare/16.0.4...16.0.5) (2026-01-06)

### Bug Fixes

* include cache_control for string-typed user messages 84aa908

### Features

* write metrics for cache write / read 54ce595

## [16.0.4](///compare/16.0.2...16.0.3) (2025-12-26)

### Features

* introduce `cacheBreakpoint` option for granular control over context caching in prompts and Anthropic API. 5100807
## [16.0.3](///compare/16.0.2...16.0.3) (2025-12-24)

### Features

* Add disclaimer to system prompt and separator to user query to clarify few-shot examples and demonstrations. b2a4ee1

## [16.0.3](///compare/16.0.1...16.0.2) (2025-12-24)

### Features

* Add disclaimer to system prompt and separator to user query to clarify few-shot examples and demonstrations. b2a4ee1
## [16.0.2](///compare/16.0.1...16.0.2) (2025-12-24)

### Features

* skip examples in prompt template rendering if missing input or output content 39c6abe

## [16.0.2](///compare/16.0.0...16.0.1) (2025-12-24)

### Features

* skip examples in prompt template rendering if missing input or output content 39c6abe
## [16.0.1](///compare/16.0.0...16.0.1) (2025-12-24)

### Features

* introduce AI context caching with breakpoint semantics for prompt hashing and update documentation. a9f38d3

## [16.0.1](///compare/15.1.1...16.0.0) (2025-12-24)

### Features

* introduce AI context caching with breakpoint semantics for prompt hashing and update documentation. a9f38d3
## [16.0.0](///compare/15.1.1...16.0.0) (2025-12-23)

### Features

* Add explicit context caching for AI models and refactor structured output example rendering in prompts. afe40c2

## [16.0.0](///compare/15.1.0...15.1.1) (2025-12-23)

### Features

* Add explicit context caching for AI models and refactor structured output example rendering in prompts. afe40c2
## [15.1.1](///compare/15.1.0...15.1.1) (2025-12-21)

### Features

* Enhance GEPA optimizer with new configuration options and structured optimization report f0ef34a

## [15.1.1](///compare/15.0.28...15.1.0) (2025-12-21)

### Features

* Enhance GEPA optimizer with new configuration options and structured optimization report f0ef34a
## [15.1.0](///compare/15.0.28...15.1.0) (2025-12-17)

## [15.1.0](///compare/15.0.27...15.0.28) (2025-12-17)
## [15.0.28](///compare/15.0.27...15.0.28) (2025-12-17)

### Features

* Add Gemini 3 Flash Preview model and update food search example to use it. f08335f

## [15.0.28](///compare/15.0.26...15.0.27) (2025-12-17)

### Features

* Add Gemini 3 Flash Preview model and update food search example to use it. f08335f
## [15.0.27](///compare/15.0.26...15.0.27) (2025-12-16)

### Features

* Add GPT-5 model definitions and update documentation to use strongly typed AI model enums. 3ff2546

### Bug Fixes

* correct Claude 4.5 Haiku model name in Vertex enum ([#474](undefined/undefined/undefined/issues/474)) 24f8e40

## [15.0.27](///compare/15.0.25...15.0.26) (2025-12-16)

### Features

* Add GPT-5 model definitions and update documentation to use strongly typed AI model enums. 3ff2546

### Bug Fixes

* correct Claude 4.5 Haiku model name in Vertex enum ([#474](undefined/undefined/undefined/issues/474)) 24f8e40
## [15.0.26](///compare/15.0.25...15.0.26) (2025-12-16)

### Features

* replace `AxLearnAgent` and `AxTuner` with `AxLearn` and update GEPA optimizer to include instruction in Pareto results. dc2742b

## [15.0.26](///compare/15.0.24...15.0.25) (2025-12-16)

### Features

* replace `AxLearnAgent` and `AxTuner` with `AxLearn` and update GEPA optimizer to include instruction in Pareto results. dc2742b
## [15.0.25](///compare/15.0.24...15.0.25) (2025-12-16)

### Features

* use strongly typed model enums in documentation examples 5201e9c

## [15.0.25](///compare/15.0.23...15.0.24) (2025-12-16)

### Features

* use strongly typed model enums in documentation examples 5201e9c
## [15.0.24](///compare/15.0.23...15.0.24) (2025-12-16)

### Features

* Introduce new DSP modules (agent, tuner, synth, judge), enhance API call retry logic with `Retry-After` header support, and update documentation and examples. 8c58902

## [15.0.24](///compare/15.0.22...15.0.23) (2025-12-16)

### Features

* Introduce new DSP modules (agent, tuner, synth, judge), enhance API call retry logic with `Retry-After` header support, and update documentation and examples. 8c58902
## [15.0.23](///compare/15.0.22...15.0.23) (2025-12-15)

## [15.0.23](///compare/15.0.21...15.0.22) (2025-12-15)
## [15.0.22](///compare/15.0.21...15.0.22) (2025-12-14)

### Features

* **azure-openai:** add structured outputs support ([#473](undefined/undefined/undefined/issues/473)) a246518

## [15.0.22](///compare/15.0.20...15.0.21) (2025-12-14)

### Features

* **azure-openai:** add structured outputs support ([#473](undefined/undefined/undefined/issues/473)) a246518
## [15.0.21](///compare/15.0.20...15.0.21) (2025-12-13)

### Features

* Introduce `AxTokenLimitError` for specific token limit detection in AI API calls and add configuration for retrying on such errors. 69539df

## [15.0.21](///compare/15.0.19...15.0.20) (2025-12-13)

### Features

* Introduce `AxTokenLimitError` for specific token limit detection in AI API calls and add configuration for retrying on such errors. 69539df
## [15.0.20](///compare/15.0.19...15.0.20) (2025-12-13)

## [15.0.20](///compare/15.0.18...15.0.19) (2025-12-13)

### Features

* Implement infrastructure-level retry for service network, status, and timeout errors, adjusting default retry and step limits. 807ad4f

## [15.0.19](///compare/15.0.17...15.0.18) (2025-12-13)

### Features

* Implement infrastructure-level retry for service network, status, and timeout errors, adjusting default retry and step limits. 807ad4f
## [15.0.18](///compare/15.0.17...15.0.18) (2025-12-12)

### Features

* Improve streaming error handling by distinguishing validation from parsing errors, optimize signature complex field detection, and add API request debug logging. 117e7d2
* Improve streaming retry logic by resetting state and committed values, and clarify complex field detection for output signatures. 0bf9d87

## [15.0.18](///compare/15.0.16...15.0.17) (2025-12-12)

### Features

* Improve streaming error handling by distinguishing validation from parsing errors, optimize signature complex field detection, and add API request debug logging. 117e7d2
* Improve streaming retry logic by resetting state and committed values, and clarify complex field detection for output signatures. 0bf9d87
## [15.0.17](///compare/15.0.16...15.0.17) (2025-12-11)

### Features

* Prevent stream duplication on retry by tracking committed values and yielding only effective deltas. 98a8480

## [15.0.17](///compare/15.0.15...15.0.16) (2025-12-11)

### Features

* Prevent stream duplication on retry by tracking committed values and yielding only effective deltas. 98a8480
## [15.0.16](///compare/15.0.15...15.0.16) (2025-12-11)

### Bug Fixes

* Prevent streaming structured output duplication by refining delta calculation and resetting retry states. 946349f

## [15.0.16](///compare/15.0.14...15.0.15) (2025-12-11)

### Bug Fixes

* Prevent streaming structured output duplication by refining delta calculation and resetting retry states. 946349f
## [15.0.15](///compare/15.0.14...15.0.15) (2025-12-11)

### Features

* Enhance AI balancer with capability-based service selection and aggregated features/metrics across services. d4acef2

### Bug Fixes

* **ace:** Refine reflector to use only input fields ([#464](undefined/undefined/undefined/issues/464)) 695dbf0

## [15.0.15](///compare/15.0.13...15.0.14) (2025-12-11)

### Features

* Enhance AI balancer with capability-based service selection and aggregated features/metrics across services. d4acef2

### Bug Fixes

* **ace:** Refine reflector to use only input fields ([#464](undefined/undefined/undefined/issues/464)) 695dbf0
## [15.0.14](///compare/15.0.13...15.0.14) (2025-12-10)

### Bug Fixes

* ensure streaming partial memory blocks only merge with other partial blocks, otherwise append as new. 5679412

## [15.0.14](///compare/15.0.12...15.0.13) (2025-12-10)

### Bug Fixes

* ensure streaming partial memory blocks only merge with other partial blocks, otherwise append as new. 5679412
## [15.0.13](///compare/15.0.12...15.0.13) (2025-12-10)

### Features

* add support for Claude 4.5 Opus model ([#467](undefined/undefined/undefined/issues/467)) 88c573b

### Bug Fixes

* **dsp:** correctly extract instruction from signature in GEPA optimizer ([#466](undefined/undefined/undefined/issues/466)) 76e7a6c, closes #463

## [15.0.13](///compare/15.0.11...15.0.12) (2025-12-10)

### Features

* add support for Claude 4.5 Opus model ([#467](undefined/undefined/undefined/issues/467)) 88c573b

### Bug Fixes

* **dsp:** correctly extract instruction from signature in GEPA optimizer ([#466](undefined/undefined/undefined/issues/466)) 76e7a6c, closes #463
## [15.0.12](///compare/15.0.11...15.0.12) (2025-12-10)

### Features

* introduce AxThoughtBlockItem type and refactor thought block handling across AI models ad92200

## [15.0.12](///compare/15.0.10...15.0.11) (2025-12-10)

### Features

* introduce AxThoughtBlockItem type and refactor thought block handling across AI models ad92200
## [15.0.11](///compare/15.0.10...15.0.11) (2025-12-09)

## [15.0.11](///compare/15.0.9...15.0.10) (2025-12-09)
## [15.0.10](///compare/15.0.9...15.0.10) (2025-12-09)

### Features

* add support for structured outputs across various AI models and enhance error handling for complex fields 816484c

## [15.0.10](///compare/15.0.8...15.0.9) (2025-12-09)

### Features

* add support for structured outputs across various AI models and enhance error handling for complex fields 816484c
## [15.0.9](///compare/15.0.8...15.0.9) (2025-12-08)

### Bug Fixes

* **anthropic:** remove unsupported structured-outputs beta header for Vertex AI ([#462](undefined/undefined/undefined/issues/462)) 8420adb
* improved ax generate error bebf924

## [15.0.9](///compare/15.0.7...15.0.8) (2025-12-08)

### Bug Fixes

* **anthropic:** remove unsupported structured-outputs beta header for Vertex AI ([#462](undefined/undefined/undefined/issues/462)) 8420adb
* improved ax generate error bebf924
## [15.0.8](///compare/15.0.7...15.0.8) (2025-12-02)

### Features

* **dsp:** Separate structured output example input fields with newlines and allow missing required fields during structured output validation in response processing. 6150f36

## [15.0.8](///compare/15.0.6...15.0.7) (2025-12-02)

### Features

* **dsp:** Separate structured output example input fields with newlines and allow missing required fields during structured output validation in response processing. 6150f36
## [15.0.7](///compare/15.0.6...15.0.7) (2025-12-01)

### Features

* enhance structured output handling with distinct extraction modes and improved prompt rendering for complex fields 7ad07fe

## [15.0.7](///compare/15.0.5...15.0.6) (2025-12-01)

### Features

* enhance structured output handling with distinct extraction modes and improved prompt rendering for complex fields 7ad07fe
## [15.0.6](///compare/15.0.5...15.0.6) (2025-12-01)

### Features

* Enhance complex object and JSON extraction, add validation tests, and improve error messages with LLM output. 100ed60

## [15.0.6](///compare/15.0.4...15.0.5) (2025-12-01)

### Features

* Enhance complex object and JSON extraction, add validation tests, and improve error messages with LLM output. 100ed60
## [15.0.5](///compare/15.0.4...15.0.5) (2025-11-29)

### Features

* add documentation for AWS Bedrock, Vercel AI SDK, and Ax Tools packages. 95962ae
* **anthropic:** add validation for arbitrary json objects in structured outputs ([#459](undefined/undefined/undefined/issues/459)) 7db81c5

## [15.0.5](///compare/15.0.3...15.0.4) (2025-11-29)

### Features

* add documentation for AWS Bedrock, Vercel AI SDK, and Ax Tools packages. 95962ae
* **anthropic:** add validation for arbitrary json objects in structured outputs ([#459](undefined/undefined/undefined/issues/459)) 7db81c5
## [15.0.4](///compare/15.0.3...15.0.4) (2025-11-28)

### Features

* **mipro:** Expand MIPROv2 optimizer to tune instructions and examples ([#453](undefined/undefined/undefined/issues/453)) 2f3e6ac

### Bug Fixes

* **ace:** Ensure only input fields are passed to curator ([#456](undefined/undefined/undefined/issues/456)) 8c0c13f
* allow f.object().array() as input field ([#452](undefined/undefined/undefined/issues/452)) d36ddd6
* **anthropic:** add anthropic-beta header for web-search on Vertex AI ([#457](undefined/undefined/undefined/issues/457)) df13f8c
* build issue 71b5ae8

## [15.0.4](///compare/15.0.2...15.0.3) (2025-11-28)

### Features

* **mipro:** Expand MIPROv2 optimizer to tune instructions and examples ([#453](undefined/undefined/undefined/issues/453)) 2f3e6ac

### Bug Fixes

* **ace:** Ensure only input fields are passed to curator ([#456](undefined/undefined/undefined/issues/456)) 8c0c13f
* allow f.object().array() as input field ([#452](undefined/undefined/undefined/issues/452)) d36ddd6
* **anthropic:** add anthropic-beta header for web-search on Vertex AI ([#457](undefined/undefined/undefined/issues/457)) df13f8c
* build issue 71b5ae8
## [15.0.3](///compare/15.0.2...15.0.3) (2025-11-24)

### Features

* Update Anthropic schema cleaning to preserve `default`, `oneOf`, `anyOf`, `allOf` and conditionally remove `additionalProperties`. dbc419c

## [15.0.3](///compare/15.0.1...15.0.2) (2025-11-24)

### Features

* Update Anthropic schema cleaning to preserve `default`, `oneOf`, `anyOf`, `allOf` and conditionally remove `additionalProperties`. dbc419c
## [15.0.2](///compare/15.0.1...15.0.2) (2025-11-23)

### Features

* Implement and document parallel function calling for Google Gemini. cb1a310

## [15.0.2](///compare/15.0.0...15.0.1) (2025-11-23)

### Features

* Implement and document parallel function calling for Google Gemini. cb1a310
## [15.0.1](///compare/15.0.0...15.0.1) (2025-11-22)

### Features

* Introduce `AxSignature.hasComplexFields()` for consistent complex type detection and update example documentation. b1dc107

## [15.0.1](///compare/14.0.44...15.0.0) (2025-11-22)

### Features

* Introduce `AxSignature.hasComplexFields()` for consistent complex type detection and update example documentation. b1dc107
* Introduce structured (XML) prompt generation with format protection and tests, and remove individual streaming result logging. f04c787

## [15.0.0](///compare/14.0.43...14.0.44) (2025-11-22)

### Features

* Introduce structured (XML) prompt generation with format protection and tests, and remove individual streaming result logging. f04c787
## [14.0.44](///compare/14.0.43...14.0.44) (2025-11-22)

### Features

* **anthropic:** update and align Vertex AI model maxTokens values ([#426](undefined/undefined/undefined/issues/426)) f042d7b

## [14.0.44](///compare/14.0.42...14.0.43) (2025-11-22)

### Features

* **anthropic:** update and align Vertex AI model maxTokens values ([#426](undefined/undefined/undefined/issues/426)) f042d7b
## [14.0.43](///compare/14.0.42...14.0.43) (2025-11-22)

### Features

* Enable Anthropic web search by updating beta headers and removing tool filtering, and reorder validator imports. 60a5663

### Bug Fixes

* **vertex:** use correct Vertex AI endpoint for global region ([#428](undefined/undefined/undefined/issues/428)) 1466bc7

## [14.0.43](///compare/14.0.41...14.0.42) (2025-11-22)

### Features

* Enable Anthropic web search by updating beta headers and removing tool filtering, and reorder validator imports. 60a5663

### Bug Fixes

* **vertex:** use correct Vertex AI endpoint for global region ([#428](undefined/undefined/undefined/issues/428)) 1466bc7
## [14.0.42](///compare/14.0.41...14.0.42) (2025-11-22)

## [14.0.42](///compare/14.0.40...14.0.41) (2025-11-22)
## [14.0.41](///compare/14.0.40...14.0.41) (2025-11-21)

### Features

* Add date and datetime field types and clarify dual syntax for format validators across documentation. f1abcab
* Introduce date and datetime format validators, add dedicated email type factory, and clarify format validation syntax in documentation. c9b16a6

## [14.0.41](///compare/14.0.39...14.0.40) (2025-11-21)

### Features

* Add date and datetime field types and clarify dual syntax for format validators across documentation. f1abcab
* Introduce date and datetime format validators, add dedicated email type factory, and clarify format validation syntax in documentation. c9b16a6
## [14.0.40](///compare/14.0.39...14.0.40) (2025-11-21)

### Features

* **anthropic:** implement extended thinking signature handling in streaming mode c73646f
* **gemini:** add Gemini 3 support with thought signatures and function calling 7b6a499
* **validation:** introduce Zod-like validation constraints for structured outputs a15e5b6

### Bug Fixes

* **anthropic:** correct prompt caching property to cache_control 20606c7
* **anthropic:** support streaming cache usage and remove beta header 8fe2bfc
* buid issues 571b775
* build issues 3fa583c

## [14.0.40](///compare/14.0.38...14.0.39) (2025-11-21)

### Features

* **anthropic:** implement extended thinking signature handling in streaming mode c73646f
* **gemini:** add Gemini 3 support with thought signatures and function calling 7b6a499
* **validation:** introduce Zod-like validation constraints for structured outputs a15e5b6

### Bug Fixes

* **anthropic:** correct prompt caching property to cache_control 20606c7
* **anthropic:** support streaming cache usage and remove beta header 8fe2bfc
* buid issues 571b775
* build issues 3fa583c
## [14.0.39](///compare/14.0.38...14.0.39) (2025-11-05)

### Bug Fixes

* **api:** improve handling of empty function parameters in Anthropic, Cohere, and Google Gemini APIs e901fdc

## [14.0.39](https://github.com/ax-llm/ax/compare/14.0.37...14.0.38) (2025-11-05)

### Bug Fixes

* **api:** improve handling of empty function parameters in Anthropic, Cohere, and Google Gemini APIs ([e901fdc](https://github.com/ax-llm/ax/commit/e901fdc675951b67aca7c923885f757d8a152c7a))
## [14.0.38](https://github.com/ax-llm/ax/compare/14.0.37...14.0.38) (2025-11-05)

### Features

* **api:** enhance function parameter handling and schema validation across multiple AI integrations ([e593e75](https://github.com/ax-llm/ax/commit/e593e7521ec231f2e9841babe8cb4dfb13bd2512))
* **caching:** implement caching functionality in AxGen and AxFlow for improved performance ([18158d9](https://github.com/ax-llm/ax/commit/18158d9ba17f749e98a7814072743911131b84a1))
* **flow:** add description and toFunction methods for enhanced flow metadata ([54dfaca](https://github.com/ax-llm/ax/commit/54dfacac6f609016f2306a02f76d28cfd726028a))

### Bug Fixes

* Hardcode error class names to prevent minification issues ([#421](https://github.com/ax-llm/ax/issues/421)) ([5267340](https://github.com/ax-llm/ax/commit/5267340459564a576b6f1c9fddff785588e78af5))

## [14.0.38](https://github.com/ax-llm/ax/compare/14.0.36...14.0.37) (2025-11-05)

### Features

* **api:** enhance function parameter handling and schema validation across multiple AI integrations ([e593e75](https://github.com/ax-llm/ax/commit/e593e7521ec231f2e9841babe8cb4dfb13bd2512))
* **caching:** implement caching functionality in AxGen and AxFlow for improved performance ([18158d9](https://github.com/ax-llm/ax/commit/18158d9ba17f749e98a7814072743911131b84a1))
* **flow:** add description and toFunction methods for enhanced flow metadata ([54dfaca](https://github.com/ax-llm/ax/commit/54dfacac6f609016f2306a02f76d28cfd726028a))

### Bug Fixes

* Hardcode error class names to prevent minification issues ([#421](https://github.com/ax-llm/ax/issues/421)) ([5267340](https://github.com/ax-llm/ax/commit/5267340459564a576b6f1c9fddff785588e78af5))
## [14.0.37](https://github.com/ax-llm/ax/compare/14.0.36...14.0.37) (2025-10-22)

## [14.0.37](https://github.com/ax-llm/ax/compare/14.0.35...14.0.36) (2025-10-22)
## [14.0.36](https://github.com/ax-llm/ax/compare/14.0.35...14.0.36) (2025-10-22)

### Features

* **anthropic:** add Claude 4.5 Haiku model and update logging for thought display ([2d84bc2](https://github.com/ax-llm/ax/commit/2d84bc266d26b3338d68fc24a86e6faaf78288b0))
* **anthropic:** add Claude 4.5 Sonnet model with pricing and token limits ([af101b4](https://github.com/ax-llm/ax/commit/af101b42593abc668877099fed474421d81de6a5))

## [14.0.36](https://github.com/ax-llm/ax/compare/14.0.34...14.0.35) (2025-10-22)

### Features

* **anthropic:** add Claude 4.5 Haiku model and update logging for thought display ([2d84bc2](https://github.com/ax-llm/ax/commit/2d84bc266d26b3338d68fc24a86e6faaf78288b0))
* **anthropic:** add Claude 4.5 Sonnet model with pricing and token limits ([af101b4](https://github.com/ax-llm/ax/commit/af101b42593abc668877099fed474421d81de6a5))
## [14.0.35](https://github.com/ax-llm/ax/compare/14.0.34...14.0.35) (2025-10-19)

### Features

* add AWS Bedrock provider integration ([#395](https://github.com/ax-llm/ax/issues/395)) ([6ce7eb3](https://github.com/ax-llm/ax/commit/6ce7eb3219c9936bec0916ca0572be9fe17c670c))

### Bug Fixes

* **google-gemini:** align Google Maps grounding types/options and retrievalConfig with Gemini api ([#393](https://github.com/ax-llm/ax/issues/393)) ([b44f534](https://github.com/ax-llm/ax/commit/b44f5340a603475728179e75baa7415767eec1e9))

## [14.0.35](https://github.com/ax-llm/ax/compare/14.0.33...14.0.34) (2025-10-19)

### Features

* add AWS Bedrock provider integration ([#395](https://github.com/ax-llm/ax/issues/395)) ([6ce7eb3](https://github.com/ax-llm/ax/commit/6ce7eb3219c9936bec0916ca0572be9fe17c670c))

### Bug Fixes

* **google-gemini:** align Google Maps grounding types/options and retrievalConfig with Gemini api ([#393](https://github.com/ax-llm/ax/issues/393)) ([b44f534](https://github.com/ax-llm/ax/commit/b44f5340a603475728179e75baa7415767eec1e9))
## [14.0.34](https://github.com/ax-llm/ax/compare/14.0.33...14.0.34) (2025-10-18)

## [14.0.34](https://github.com/ax-llm/ax/compare/14.0.32...14.0.33) (2025-10-18)
## [14.0.33](https://github.com/ax-llm/ax/compare/14.0.32...14.0.33) (2025-10-17)

### Features

* add GPT-4.1 nano model support ([#387](https://github.com/ax-llm/ax/issues/387)) ([0aa4aa2](https://github.com/ax-llm/ax/commit/0aa4aa2ceed1ba61106711baed6ce962cf2eb604))

## [14.0.33](https://github.com/ax-llm/ax/compare/14.0.32...14.0.33) (2025-10-17)

### Features

* Add support for caching the system prompt in Anthropic models ([#391](https://github.com/ax-llm/ax/pull/391)) ([92afffc](https://github.com/ax-llm/ax/commit/92afffcf1a60edecd0c0804eae2c0d6deda8d508))
* docs: Created docs/ARCHITECTURE.md ([#390](https://github.com/ax-llm/ax/pull/390)) ([61ac71b](https://github.com/ax-llm/ax/commit/61ac71b6a61fda7e91c18460f8482fd2267a2e29))
* feat: add GPT-4.1 nano model support ([#387](https://github.com/ax-llm/ax/pull/387)) ([0aa4aa2](https://github.com/ax-llm/ax/commit/0aa4aa2ceed1ba61106711baed6ce962cf2eb604))

## [14.0.32](https://github.com/ax-llm/ax/compare/14.0.30...14.0.31) (2025-10-15)

### Features

* **ace:** implement agentic context engineering ([#386](https://github.com/ax-llm/ax/issues/386)) ([a54eb50](https://github.com/ax-llm/ax/commit/a54eb50b9069eae5e00d02c683cdce459e7d596c))

### Bug Fixes

* **flow/planner:** update regex for block splitting to handle whitespace correctly ([7e8ad09](https://github.com/ax-llm/ax/commit/7e8ad09ff599c8660f0754c4b71c28bee2026774))
* handle numeric zero values in prompt field rendering ([#382](https://github.com/ax-llm/ax/issues/382)) ([d06849c](https://github.com/ax-llm/ax/commit/d06849c70c1cc2d61f5ab82c435fbbc3b027e190))
* log originating error in balancer ([#385](https://github.com/ax-llm/ax/issues/385)) ([70ca5e5](https://github.com/ax-llm/ax/commit/70ca5e563f706a00d9a858dbdae5f4b047b94c8f))
* **rag): guard undefined retrievalResults and guarantee non-empty finalContext; fix(flow/planner:** avoid executing map transforms during analysis to prevent mock side effects; build: green across workspaces; closes [#323](https://github.com/ax-llm/ax/issues/323) ([d1bce5b](https://github.com/ax-llm/ax/commit/d1bce5b5f2bb32100a8fb2c90041ff0979d30a8b))
## [14.0.31](https://github.com/ax-llm/ax/compare/14.0.30...14.0.31) (2025-10-08)

### Features

* add thoughtBlock to AxChatResponseResult and enhance validation ([7b49f65](https://github.com/ax-llm/ax/commit/7b49f65bf5474fb1c9e337e76e231c74ad21da98))

## [14.0.31](https://github.com/ax-llm/ax/compare/14.0.29...14.0.30) (2025-10-08)

### Features

* add thoughtBlock to AxChatResponseResult and enhance validation ([7b49f65](https://github.com/ax-llm/ax/commit/7b49f65bf5474fb1c9e337e76e231c74ad21da98))
## [14.0.30](https://github.com/ax-llm/ax/compare/14.0.29...14.0.30) (2025-10-07)

### Features

* enhance README with new examples and Fluent Signature API ([5cd30db](https://github.com/ax-llm/ax/commit/5cd30db98271646f3119d2fd96a734063928cc80))

## [14.0.30](https://github.com/ax-llm/ax/compare/14.0.28...14.0.29) (2025-10-07)

### Features

* enhance README with new examples and Fluent Signature API ([5cd30db](https://github.com/ax-llm/ax/commit/5cd30db98271646f3119d2fd96a734063928cc80))
## [14.0.29](https://github.com/ax-llm/ax/compare/14.0.28...14.0.29) (2025-10-04)

### Bug Fixes

* add GEPA feedback type hooks to AxCompileOptions ([#376](https://github.com/ax-llm/ax/issues/376)) ([4700c7e](https://github.com/ax-llm/ax/commit/4700c7e8e92ea3c52d9dd34020d466501dbef6bc))

## [14.0.29](https://github.com/ax-llm/ax/compare/14.0.27...14.0.28) (2025-10-04)

### Bug Fixes

* add GEPA feedback type hooks to AxCompileOptions ([#376](https://github.com/ax-llm/ax/issues/376)) ([4700c7e](https://github.com/ax-llm/ax/commit/4700c7e8e92ea3c52d9dd34020d466501dbef6bc))
## [14.0.28](https://github.com/ax-llm/ax/compare/14.0.27...14.0.28) (2025-09-28)

### Features

* add support flags for Google Gemini models ([5e785f0](https://github.com/ax-llm/ax/commit/5e785f0691c3d9e85adb63ef5e974acca6201d3a))

## [14.0.28](https://github.com/ax-llm/ax/compare/14.0.26...14.0.27) (2025-09-28)

### Features

* add support flags for Google Gemini models ([5e785f0](https://github.com/ax-llm/ax/commit/5e785f0691c3d9e85adb63ef5e974acca6201d3a))
## [14.0.27](https://github.com/ax-llm/ax/compare/14.0.26...14.0.27) (2025-09-28)

### Features

* add GEPA multi-objective optimization example and enhance documentation ([f64189c](https://github.com/ax-llm/ax/commit/f64189c45844ae7149f0d35a4aa7f7b792ba0a5d))
* integrate Vercel AI SDK v5 support and update dependencies ([3acb408](https://github.com/ax-llm/ax/commit/3acb4085e14b8845f075c84bdd55c5e9277b6b71))

### Bug Fixes

* clean up code formatting and improve consistency in examples ([f4af653](https://github.com/ax-llm/ax/commit/f4af653a737b7c0532c0e7d06066c6c5bfcb045e))

## [14.0.27](https://github.com/ax-llm/ax/compare/14.0.25...14.0.26) (2025-09-28)

### Features

* add GEPA multi-objective optimization example and enhance documentation ([f64189c](https://github.com/ax-llm/ax/commit/f64189c45844ae7149f0d35a4aa7f7b792ba0a5d))
* integrate Vercel AI SDK v5 support and update dependencies ([3acb408](https://github.com/ax-llm/ax/commit/3acb4085e14b8845f075c84bdd55c5e9277b6b71))

### Bug Fixes

* clean up code formatting and improve consistency in examples ([f4af653](https://github.com/ax-llm/ax/commit/f4af653a737b7c0532c0e7d06066c6c5bfcb045e))
## [14.0.26](https://github.com/ax-llm/ax/compare/14.0.25...14.0.26) (2025-09-15)

### Features

* enhance debug handling in AxBaseAI and global settings ([355640b](https://github.com/ax-llm/ax/commit/355640bd6a47730f8a05bb535d8f03b43d2f8f7f))

## [14.0.26](https://github.com/ax-llm/ax/compare/14.0.24...14.0.25) (2025-09-15)

### Features

* enhance debug handling in AxBaseAI and global settings ([355640b](https://github.com/ax-llm/ax/commit/355640bd6a47730f8a05bb535d8f03b43d2f8f7f))
## [14.0.25](https://github.com/ax-llm/ax/compare/14.0.24...14.0.25) (2025-09-14)

### Features

* enhance assertion capabilities in AxGen and documentation updates ([2770a07](https://github.com/ax-llm/ax/commit/2770a074adc883b55dfc655d3d46143dbf00c017))
* GEPA: enable optimizedProgram interface to mirror MiPRO ([#350](https://github.com/ax-llm/ax/issues/350)) ([9b1ae9a](https://github.com/ax-llm/ax/commit/9b1ae9a21c62ec913bad5dc38481a271e3facac2))
* unify GEPA and MiPRO interfaces for consistent optimization workflows ([7cf8e28](https://github.com/ax-llm/ax/commit/7cf8e289dbc38af57cb08e6e92b0ebbbcb2516bb))

## [14.0.25](https://github.com/ax-llm/ax/compare/14.0.23...14.0.24) (2025-09-14)

### Features

* enhance assertion capabilities in AxGen and documentation updates ([2770a07](https://github.com/ax-llm/ax/commit/2770a074adc883b55dfc655d3d46143dbf00c017))
* GEPA: enable optimizedProgram interface to mirror MiPRO ([#350](https://github.com/ax-llm/ax/issues/350)) ([9b1ae9a](https://github.com/ax-llm/ax/commit/9b1ae9a21c62ec913bad5dc38481a271e3facac2))
* unify GEPA and MiPRO interfaces for consistent optimization workflows ([7cf8e28](https://github.com/ax-llm/ax/commit/7cf8e289dbc38af57cb08e6e92b0ebbbcb2516bb))
## [14.0.24](https://github.com/ax-llm/ax/compare/14.0.23...14.0.24) (2025-09-13)

### Bug Fixes

* enhance error handling in AxGen class ([aa76a28](https://github.com/ax-llm/ax/commit/aa76a28d8a77b933acce9ef1a075ce5b5027d37a))

## [14.0.24](https://github.com/ax-llm/ax/compare/14.0.22...14.0.23) (2025-09-13)

### Bug Fixes

* enhance error handling in AxGen class ([aa76a28](https://github.com/ax-llm/ax/commit/aa76a28d8a77b933acce9ef1a075ce5b5027d37a))
## [14.0.23](https://github.com/ax-llm/ax/compare/14.0.22...14.0.23) (2025-09-12)

### Features

* update fluent API to remove nested helper functions and enhance type inference ([15250f2](https://github.com/ax-llm/ax/commit/15250f26aa5dc9f6acb6648e0f4a8ba0d9f206ed))

## [14.0.23](https://github.com/ax-llm/ax/compare/14.0.21...14.0.22) (2025-09-12)

### Features

* update fluent API to remove nested helper functions and enhance type inference ([15250f2](https://github.com/ax-llm/ax/commit/15250f26aa5dc9f6acb6648e0f4a8ba0d9f206ed))
## [14.0.22](https://github.com/ax-llm/ax/compare/14.0.21...14.0.22) (2025-09-12)

### Bug Fixes

* refactor MCP transport imports and update documentation ([ee4d976](https://github.com/ax-llm/ax/commit/ee4d976c2ac3a71f197978379e741a8fc5dae585))

## [14.0.22](https://github.com/ax-llm/ax/compare/14.0.20...14.0.21) (2025-09-12)

### Bug Fixes

* refactor MCP transport imports and update documentation ([ee4d976](https://github.com/ax-llm/ax/commit/ee4d976c2ac3a71f197978379e741a8fc5dae585))
## [14.0.21](https://github.com/ax-llm/ax/compare/14.0.20...14.0.21) (2025-09-11)

### ⚠ BREAKING CHANGES

* **gepa:** compile now throws if `options.maxMetricCalls` is absent or non-positive.

* fix(gepa): only skip reflective after an evaluated merge attempt\n\nAlign single-module merge gating with the reference engine so reflective mutation is skipped only when a merge is actually attempted, improving behavioral parity and avoiding lost reflective iterations when no valid merge pair exists.

* docs(optimize): migrate multi-objective docs to GEPA/GEPA-Flow using compile (remove compilePareto)

### Features

* enhance AxExamples utility and improve fluent API type inference ([45897fc](https://github.com/ax-llm/ax/commit/45897fc19404197a01c91ba7b7aaa9c54c1e03cc))
* **gepa:** GEPA/GEPA-Flow Pareto optimizers + docs alignment ([#341](https://github.com/ax-llm/ax/issues/341)) ([f61c18a](https://github.com/ax-llm/ax/commit/f61c18a9b11a6e36f783f6937c0e9104cf168c1f))
* **mcp:** OAuth 2.1 for HTTP/SSE transports + Notion OAuth examples ([#340](https://github.com/ax-llm/ax/issues/340)) ([4f8c922](https://github.com/ax-llm/ax/commit/4f8c922627ad6d973c42615d8eb0d7f9e7a649d1))

### Bug Fixes

* enhance memory tag validation and retry logic in tests ([adecf29](https://github.com/ax-llm/ax/commit/adecf29904f8df5d634f6eedbca1ad7c6927e56f))
* improve code formatting and cleanup in tests and base AI implementation ([eba5f39](https://github.com/ax-llm/ax/commit/eba5f393f1c397dba7848992fefa8157e8cd3531))
* improve token budget handling and update model references ([6868de6](https://github.com/ax-llm/ax/commit/6868de61805bd42d8c04f39a65edd72363a29cad))
* streamline memory tag management and improve test coverage ([870ebe2](https://github.com/ax-llm/ax/commit/870ebe2b4e7ef604fb8976acfe9d5cd41ac6ec62))
* update AxMultiMetricFn type definition and clean up imports ([06c3960](https://github.com/ax-llm/ax/commit/06c3960fc86a3f27d92e65e6ff4bba21242a7102))
* update typedef to support async version ([#294](https://github.com/ax-llm/ax/issues/294)) ([45f07a2](https://github.com/ax-llm/ax/commit/45f07a2ec32255fe1f9adb888358aa11ffad354a))

## [14.0.21](https://github.com/ax-llm/ax/compare/14.0.19...14.0.20) (2025-09-11)

### ⚠ BREAKING CHANGES

* **gepa:** compile now throws if `options.maxMetricCalls` is absent or non-positive.

* fix(gepa): only skip reflective after an evaluated merge attempt\n\nAlign single-module merge gating with the reference engine so reflective mutation is skipped only when a merge is actually attempted, improving behavioral parity and avoiding lost reflective iterations when no valid merge pair exists.

* docs(optimize): migrate multi-objective docs to GEPA/GEPA-Flow using compile (remove compilePareto)

### Features

* enhance AxExamples utility and improve fluent API type inference ([45897fc](https://github.com/ax-llm/ax/commit/45897fc19404197a01c91ba7b7aaa9c54c1e03cc))
* **gepa:** GEPA/GEPA-Flow Pareto optimizers + docs alignment ([#341](https://github.com/ax-llm/ax/issues/341)) ([f61c18a](https://github.com/ax-llm/ax/commit/f61c18a9b11a6e36f783f6937c0e9104cf168c1f))
* **mcp:** OAuth 2.1 for HTTP/SSE transports + Notion OAuth examples ([#340](https://github.com/ax-llm/ax/issues/340)) ([4f8c922](https://github.com/ax-llm/ax/commit/4f8c922627ad6d973c42615d8eb0d7f9e7a649d1))

### Bug Fixes

* enhance memory tag validation and retry logic in tests ([adecf29](https://github.com/ax-llm/ax/commit/adecf29904f8df5d634f6eedbca1ad7c6927e56f))
* improve code formatting and cleanup in tests and base AI implementation ([eba5f39](https://github.com/ax-llm/ax/commit/eba5f393f1c397dba7848992fefa8157e8cd3531))
* improve token budget handling and update model references ([6868de6](https://github.com/ax-llm/ax/commit/6868de61805bd42d8c04f39a65edd72363a29cad))
* streamline memory tag management and improve test coverage ([870ebe2](https://github.com/ax-llm/ax/commit/870ebe2b4e7ef604fb8976acfe9d5cd41ac6ec62))
* update AxMultiMetricFn type definition and clean up imports ([06c3960](https://github.com/ax-llm/ax/commit/06c3960fc86a3f27d92e65e6ff4bba21242a7102))
* update typedef to support async version ([#294](https://github.com/ax-llm/ax/issues/294)) ([45f07a2](https://github.com/ax-llm/ax/commit/45f07a2ec32255fe1f9adb888358aa11ffad354a))
## [14.0.20](https://github.com/ax-llm/ax/compare/14.0.19...14.0.20) (2025-09-02)

## [14.0.20](https://github.com/ax-llm/ax/compare/14.0.18...14.0.19) (2025-09-02)
## [14.0.19](https://github.com/ax-llm/ax/compare/14.0.18...14.0.19) (2025-08-29)

### Bug Fixes

* bind provider implementation methods to preserve context ([86c92e4](https://github.com/ax-llm/ax/commit/86c92e4f536cd85371ef45bd15b5f6209072adaf))

## [14.0.19](https://github.com/ax-llm/ax/compare/14.0.17...14.0.18) (2025-08-29)

### Bug Fixes

* bind provider implementation methods to preserve context ([86c92e4](https://github.com/ax-llm/ax/commit/86c92e4f536cd85371ef45bd15b5f6209072adaf))
## [14.0.18](https://github.com/ax-llm/ax/compare/14.0.17...14.0.18) (2025-08-28)

## [14.0.18](https://github.com/ax-llm/ax/compare/14.0.16...14.0.17) (2025-08-28)
## [14.0.17](https://github.com/ax-llm/ax/compare/14.0.16...14.0.17) (2025-08-28)

### Features

* introduce AxStopFunctionCallException and enhance function call handling ([71e8e63](https://github.com/ax-llm/ax/commit/71e8e633f0f1a009b86552a3046967221ae29038))

### Bug Fixes

* refine field extraction logic and update test cases ([d9d9836](https://github.com/ax-llm/ax/commit/d9d983666a658b9d21b33757a063b5389296d512))

## [14.0.17](https://github.com/ax-llm/ax/compare/14.0.15...14.0.16) (2025-08-28)

### Features

* introduce AxStopFunctionCallException and enhance function call handling ([71e8e63](https://github.com/ax-llm/ax/commit/71e8e633f0f1a009b86552a3046967221ae29038))

### Bug Fixes

* refine field extraction logic and update test cases ([d9d9836](https://github.com/ax-llm/ax/commit/d9d983666a658b9d21b33757a063b5389296d512))
## [14.0.16](https://github.com/ax-llm/ax/compare/14.0.15...14.0.16) (2025-08-13)

### Bug Fixes

* enhance debug parameter handling in response processing ([0d36063](https://github.com/ax-llm/ax/commit/0d36063386241dc5626dc96a8c2179e0f5721f4c))

## [14.0.16](https://github.com/ax-llm/ax/compare/14.0.14...14.0.15) (2025-08-13)

### Bug Fixes

* enhance debug parameter handling in response processing ([0d36063](https://github.com/ax-llm/ax/commit/0d36063386241dc5626dc96a8c2179e0f5721f4c))
## [14.0.15](https://github.com/ax-llm/ax/compare/14.0.14...14.0.15) (2025-08-13)

### Features

* add comprehensive documentation for AI providers, DSPy signatures, and AxFlow ([09c324a](https://github.com/ax-llm/ax/commit/09c324a26d91c87fed66ae5910a4b2e265028e64))
* enhance documentation with new Examples Guide and improved links ([e39300b](https://github.com/ax-llm/ax/commit/e39300be36efa59267a98508cfde51c9ab5022a0))
* enhance logging functionality with ChatResponseCitations support ([ec87e3a](https://github.com/ax-llm/ax/commit/ec87e3a5af7e17293ccd0528c57220d464ca5c73))

## [14.0.15](https://github.com/ax-llm/ax/compare/14.0.13...14.0.14) (2025-08-13)

### Features

* add comprehensive documentation for AI providers, DSPy signatures, and AxFlow ([09c324a](https://github.com/ax-llm/ax/commit/09c324a26d91c87fed66ae5910a4b2e265028e64))
* enhance documentation with new Examples Guide and improved links ([e39300b](https://github.com/ax-llm/ax/commit/e39300be36efa59267a98508cfde51c9ab5022a0))
* enhance logging functionality with ChatResponseCitations support ([ec87e3a](https://github.com/ax-llm/ax/commit/ec87e3a5af7e17293ccd0528c57220d464ca5c73))
## [14.0.14](https://github.com/ax-llm/ax/compare/14.0.13...14.0.14) (2025-08-12)

### Features

* add comprehensive API and Quick Start documentation ([4fbbf45](https://github.com/ax-llm/ax/commit/4fbbf452c5e0736ceb5a598d2d46a97c36eee7f1))
