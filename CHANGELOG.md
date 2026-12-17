# Changelog

Every released version of the panel, newest first: the commits each release carried over the tag before it,
grouped by what a reader gets from them. Generated from git history — `npm run changelog` rewrites this file and
`npm run changelog:check` fails when it is stale. Do not edit it by hand.

**What changed since the build I am running?** The board's config line names the build (`v3.5.7 · …`).
Pass that version here and read only what came after it:

```
npm run changelog -- --since v0.80.0
```

1136 releases from v0.1.0 (2026-10-20) to v3.5.7 (2026-12-17), 3916 commits between the tags. Every release is anchored by an
annotated tag at the commit that first declared its version on main; `npm run verify:version-tags` fails when a
bump has no tag, or when a version tag names a commit main never carried.

## v3.5.7 — 2026-12-17 · 3 commits

[`21c3a6a`](https://github.com/JLRoper/agent-worktree-gui/commit/21c3a6aff868d943fa9b7491b2a372847bbbd7c1) · [compare v3.5.6...v3.5.7](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.6...v3.5.7)

### Fixed

- fix(land): a CHANGELOG.md-only delta no longer strands the tag and the render (row 1197) ([`0b74426`](https://github.com/JLRoper/agent-worktree-gui/commit/0b74426901201888ee09dd2868b5250059b1e7ff))

### Docs & tests

- docs: render the changelog - 1135 releases ([`165daa8`](https://github.com/JLRoper/agent-worktree-gui/commit/165daa85fa1ca4df889adf25a2ebb74b3cd7fc61))

### Other

- chore: 3.5.7 - the version this landing carries ([`21c3a6a`](https://github.com/JLRoper/agent-worktree-gui/commit/21c3a6aff868d943fa9b7491b2a372847bbbd7c1))

## v3.5.6 — 2026-12-17 · 4 commits

[`4a520f1`](https://github.com/JLRoper/agent-worktree-gui/commit/4a520f12a2568e0de46d0c5a9c8d3577916fabe5) · [compare v3.5.5...v3.5.6](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.5...v3.5.6)

### Fixed

- fix(queue): a done row keeps the attempt that finished, and the temp-tree teardown stops racing its own write (row 1193) ([`a9a46fe`](https://github.com/JLRoper/agent-worktree-gui/commit/a9a46fe84c72f2ac30c8b7b62a6db7b9ce79d189))

### Docs & tests

- docs(css): the receipts page names the landing's own number (row 1195) ([`85773d9`](https://github.com/JLRoper/agent-worktree-gui/commit/85773d9537e9461f0a7e5ba95b4c44db5871151d))
- docs: render the changelog - 1134 releases ([`f932d9f`](https://github.com/JLRoper/agent-worktree-gui/commit/f932d9ff85f5aae534dc2b12c4c1f981e9d7fe92))

### Other

- chore: 3.5.6 - the version this landing carries ([`4a520f1`](https://github.com/JLRoper/agent-worktree-gui/commit/4a520f12a2568e0de46d0c5a9c8d3577916fabe5))

## v3.5.5 — 2026-12-17 · 3 commits

[`efe8444`](https://github.com/JLRoper/agent-worktree-gui/commit/efe8444e1dd754ae69b577f9751c784085d86318) · [compare v3.5.4...v3.5.5](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.4...v3.5.5)

### Fixed

- fix(gate): the css split's six origin removals and nine edits are receipted (row 1195) ([`5141779`](https://github.com/JLRoper/agent-worktree-gui/commit/5141779c6bf19033ebefbcd85a40e83f3c38f8fa))

### Docs & tests

- docs: render the changelog - 1133 releases ([`3a885a2`](https://github.com/JLRoper/agent-worktree-gui/commit/3a885a2b2f8e032cbe16cd53c21c0c707d2681fc))

### Other

- chore: 3.5.5 - the version this landing carries ([`efe8444`](https://github.com/JLRoper/agent-worktree-gui/commit/efe8444e1dd754ae69b577f9751c784085d86318))

## v3.5.4 — 2026-12-17 · 4 commits

[`e274db2`](https://github.com/JLRoper/agent-worktree-gui/commit/e274db2cccaebb4a35b0625066efe13373364964) · [compare v3.5.3...v3.5.4](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.3...v3.5.4)

### Docs & tests

- docs: the main-reds report, before and after, with the row-chips race forced (row 1186) ([`8f2c927`](https://github.com/JLRoper/agent-worktree-gui/commit/8f2c927078d32571010fc7917dfab2560e31c24c))
- docs: render the changelog - 1132 releases ([`d00ac94`](https://github.com/JLRoper/agent-worktree-gui/commit/d00ac941c22aea0b01e49e00c7f93eb96391fe82))
- docs(reports): the 3.4.0 changelog render was owed a tag, and the tag is repaired (row 1190) ([`8312208`](https://github.com/JLRoper/agent-worktree-gui/commit/83122088f78e800fd3b1614c78eb7c1530047f19))

### Other

- chore: 3.5.4 - the version this landing carries ([`e274db2`](https://github.com/JLRoper/agent-worktree-gui/commit/e274db2cccaebb4a35b0625066efe13373364964))

## v3.5.3 — 2026-12-17 · 3 commits

[`ffb2c69`](https://github.com/JLRoper/agent-worktree-gui/commit/ffb2c692364914233a68a1f7cbe8f010fd274cd0) · [compare v3.5.2...v3.5.3](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.2...v3.5.3)

### Fixed

- fix(main): the five red files and the row-chips split read (row 1186) ([`ed4dbb5`](https://github.com/JLRoper/agent-worktree-gui/commit/ed4dbb5afd55a6b62a0db0b35949ad3a79b35a10))

### Docs & tests

- docs: render the changelog - 1131 releases ([`16feb91`](https://github.com/JLRoper/agent-worktree-gui/commit/16feb91fcc79f523a9b529235754a6ebf47cc894))

### Other

- chore: 3.5.3 - the version this landing carries ([`ffb2c69`](https://github.com/JLRoper/agent-worktree-gui/commit/ffb2c692364914233a68a1f7cbe8f010fd274cd0))

## v3.5.2 — 2026-12-17 · 3 commits

[`6b62e18`](https://github.com/JLRoper/agent-worktree-gui/commit/6b62e1831704f9851159d28ed658f4bf060f1499) · [compare v3.5.1...v3.5.2](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.1...v3.5.2)

### Docs & tests

- docs: render the changelog - 1130 releases ([`f843a59`](https://github.com/JLRoper/agent-worktree-gui/commit/f843a59eb9a960d33bde9f8ca8304defec15ae9a))
- docs(css): judge the pin's four losses and six additions (row 1187) ([`83bef12`](https://github.com/JLRoper/agent-worktree-gui/commit/83bef12c072ddfc44e635250fe882c4d138d2a06))

### Other

- chore: 3.5.2 - the version this landing carries ([`6b62e18`](https://github.com/JLRoper/agent-worktree-gui/commit/6b62e1831704f9851159d28ed658f4bf060f1499))

## v3.5.1 — 2026-12-17 · 3 commits

[`56c92b7`](https://github.com/JLRoper/agent-worktree-gui/commit/56c92b7011f87e5da6d38e7d12150a23885f3083) · [compare v3.5.0...v3.5.1](https://github.com/JLRoper/agent-worktree-gui/compare/v3.5.0...v3.5.1)

### Fixed

- fix(landing): the self-merge sentence names both honest mechanisms (row 1177) ([`4ca184b`](https://github.com/JLRoper/agent-worktree-gui/commit/4ca184b7d8e8aea3b900407d96d7bc8a13afcfb3))

### Docs & tests

- docs: render the changelog - 1129 releases ([`4f26096`](https://github.com/JLRoper/agent-worktree-gui/commit/4f2609678a801f33148414fe02583f85b7b98d42))

### Other

- chore: 3.5.1 - the version this landing carries ([`56c92b7`](https://github.com/JLRoper/agent-worktree-gui/commit/56c92b7011f87e5da6d38e7d12150a23885f3083))

## v3.5.0 — 2026-12-17 · 3 commits

[`34d3229`](https://github.com/JLRoper/agent-worktree-gui/commit/34d3229247371117680861f082a5d3ddb187e1ee) · [compare v3.4.2...v3.5.0](https://github.com/JLRoper/agent-worktree-gui/compare/v3.4.2...v3.5.0)

### Fixed

- fix(queue): the legacy thread field names the row's live attempt, not the first that ran (row 1189) ([`d41c037`](https://github.com/JLRoper/agent-worktree-gui/commit/d41c0373f4f5e485e55d7eb58543e90e38160874))

### Docs & tests

- docs: render the changelog - 1128 releases ([`9910082`](https://github.com/JLRoper/agent-worktree-gui/commit/991008286af91b2d67ee3b4e5d18647c65574782))

### Other

- chore: 3.5.0 - the version this landing carries ([`34d3229`](https://github.com/JLRoper/agent-worktree-gui/commit/34d3229247371117680861f082a5d3ddb187e1ee))

## v3.4.2 — 2026-12-17 · 3 commits

[`0cc83a1`](https://github.com/JLRoper/agent-worktree-gui/commit/0cc83a1c98c9a690cb8cceded74a5d05918da530) · [compare v3.4.0...v3.4.2](https://github.com/JLRoper/agent-worktree-gui/compare/v3.4.0...v3.4.2)

### Fixed

- fix(test): reap leaked sandbox panels and stop their supervisors cleanly ([`7dc32ef`](https://github.com/JLRoper/agent-worktree-gui/commit/7dc32efabad3f5dc52ca079ac0b38d46d99ebb09))

### Docs & tests

- test(deliverables): the gate waits for the browser window, and the report carries the second run (row 1166) ([`8deaa2b`](https://github.com/JLRoper/agent-worktree-gui/commit/8deaa2bc0777ed3ecf52687089b9541b5b7e6844))

### Other

- chore: 3.4.2 - the version this landing carries ([`0cc83a1`](https://github.com/JLRoper/agent-worktree-gui/commit/0cc83a1c98c9a690cb8cceded74a5d05918da530))

## v3.4.0 — 2026-12-17 · 3 commits

[`8233996`](https://github.com/JLRoper/agent-worktree-gui/commit/8233996985e97e0aa26aa394f2ecaa41696f3487) · [compare v3.3.2...v3.4.0](https://github.com/JLRoper/agent-worktree-gui/compare/v3.3.2...v3.4.0)

### Added

- feat(deliverables): Open raises the window that already shows the file, and a space in the filter is an AND (row 1166) ([`b97e009`](https://github.com/JLRoper/agent-worktree-gui/commit/b97e009fbd0b93daf469932aebefa550c3506ac0))

### Docs & tests

- docs: render the changelog - 1126 releases ([`51a4aef`](https://github.com/JLRoper/agent-worktree-gui/commit/51a4aef1938f528259f3046402c062ee9761a4ec))

### Other

- chore: 3.4.0 - the version this landing carries ([`8233996`](https://github.com/JLRoper/agent-worktree-gui/commit/8233996985e97e0aa26aa394f2ecaa41696f3487))

## v3.3.2 — 2026-12-17 · 4 commits

[`e409499`](https://github.com/JLRoper/agent-worktree-gui/commit/e40949947bc7cac763689cc0e8aac245c6c4c1ce) · [compare v3.3.0...v3.3.2](https://github.com/JLRoper/agent-worktree-gui/compare/v3.3.0...v3.3.2)

### Fixed

- fix(loop): judge a repeated call by the run's tree, not only its console (row 1184) ([`80a5653`](https://github.com/JLRoper/agent-worktree-gui/commit/80a56534532d2c7078130fe45869386c6584866c))

### Docs & tests

- docs: render the changelog - 1125 releases ([`914c89c`](https://github.com/JLRoper/agent-worktree-gui/commit/914c89c61026e95af48afa0e10bee87db3248c40))

### Other

- chore(css): re-pin the split rules on the base this landing carries (row 1175) ([`87f189c`](https://github.com/JLRoper/agent-worktree-gui/commit/87f189cd1a1ab66b75755db804baaaef13f902a3))
- chore: 3.3.2 - the version this landing carries ([`e409499`](https://github.com/JLRoper/agent-worktree-gui/commit/e40949947bc7cac763689cc0e8aac245c6c4c1ce))

## v3.3.0 — 2026-12-17 · 3 commits

[`c0db39d`](https://github.com/JLRoper/agent-worktree-gui/commit/c0db39d5206f7db10b06feda72bab51322e2316f) · [compare v3.2.4...v3.3.0](https://github.com/JLRoper/agent-worktree-gui/compare/v3.2.4...v3.3.0)

### Added

- feat(chart): fold orphan container rows into one group, and name what a delete would lose (row 1175) ([`07cb4fc`](https://github.com/JLRoper/agent-worktree-gui/commit/07cb4fc73a708218fdba158b238ad04df9ca1269))

### Docs & tests

- docs: render the changelog - 1124 releases ([`db49e4d`](https://github.com/JLRoper/agent-worktree-gui/commit/db49e4d77de3a4182a7eff7b276b23fa1b758f7e))

### Other

- chore: 3.3.0 - the version this landing carries ([`c0db39d`](https://github.com/JLRoper/agent-worktree-gui/commit/c0db39d5206f7db10b06feda72bab51322e2316f))

## v3.2.4 — 2026-12-17 · 3 commits

[`8d214cc`](https://github.com/JLRoper/agent-worktree-gui/commit/8d214cc0b9a11788b56dedbf6e75701819f33f43) · [compare v3.2.3...v3.2.4](https://github.com/JLRoper/agent-worktree-gui/compare/v3.2.3...v3.2.4)

### Fixed

- fix(queue): the list read asks only the rows the pane draws, and the pane says refreshing (row 1174) (#1303) ([`8d214cc`](https://github.com/JLRoper/agent-worktree-gui/commit/8d214cc0b9a11788b56dedbf6e75701819f33f43))

### Docs & tests

- docs(reports): the landing carries 3.2.3 ([`b3e494d`](https://github.com/JLRoper/agent-worktree-gui/commit/b3e494d341bc20084104230814b622b116456bad))
- docs: render the changelog - 1123 releases ([`9173a3b`](https://github.com/JLRoper/agent-worktree-gui/commit/9173a3b47d7c80aad9d0c442d2ee38cb1b77ff6a))

## v3.2.3 — 2026-12-17 · 5 commits

[`b3a6ec0`](https://github.com/JLRoper/agent-worktree-gui/commit/b3a6ec0835b64f7e2b4f678618d3c6c2b5b43ed7) · [compare v3.2.2...v3.2.3](https://github.com/JLRoper/agent-worktree-gui/compare/v3.2.2...v3.2.3)

### Fixed

- fix(comments): the three stale pointers row 1181 names ([`260025c`](https://github.com/JLRoper/agent-worktree-gui/commit/260025c9dbf3557c21f15737d742964fae314551))

### Docs & tests

- test(spawn): name the canary fixture tree relatively, so the push gate stays honest ([`28ca04b`](https://github.com/JLRoper/agent-worktree-gui/commit/28ca04b5fe877cc9a0aaae4af122e3447ea9ffd3))
- docs: render the changelog - 1122 releases ([`39c064f`](https://github.com/JLRoper/agent-worktree-gui/commit/39c064f24e4629972a98550aa27810de601466be))
- docs(reports): the row 1181 stale-comment report ([`3f7134b`](https://github.com/JLRoper/agent-worktree-gui/commit/3f7134b71e3de911631439e59e4f0f6266c920a8))

### Other

- chore: 3.2.3 - the version this landing carries ([`b3a6ec0`](https://github.com/JLRoper/agent-worktree-gui/commit/b3a6ec0835b64f7e2b4f678618d3c6c2b5b43ed7))

## v3.2.2 — 2026-12-17 · 3 commits

[`b4e75ad`](https://github.com/JLRoper/agent-worktree-gui/commit/b4e75ad6a12330a6f2dcb189a884c3ea434dd2f1) · [compare v3.2.0...v3.2.2](https://github.com/JLRoper/agent-worktree-gui/compare/v3.2.0...v3.2.2)

### Fixed

- fix(spawn): the dropped-line notice waits for the cut it judges (row 1177) ([`4d1100c`](https://github.com/JLRoper/agent-worktree-gui/commit/4d1100c372ad4d407849fd29fcbee1b5509be1e4))

### Docs & tests

- docs: render the changelog - 1121 releases ([`830bc52`](https://github.com/JLRoper/agent-worktree-gui/commit/830bc52899db6fd2fd34baf288296b9c1d22671b))

### Other

- chore: 3.2.2 - the version this landing carries ([`b4e75ad`](https://github.com/JLRoper/agent-worktree-gui/commit/b4e75ad6a12330a6f2dcb189a884c3ea434dd2f1))

## v3.2.0 — 2026-12-17 · 4 commits

[`a11853d`](https://github.com/JLRoper/agent-worktree-gui/commit/a11853da7af2d15d98438e3487957440197f52f8) · [compare v3.1.5...v3.2.0](https://github.com/JLRoper/agent-worktree-gui/compare/v3.1.5...v3.2.0)

### Added

- feat(panel): the row's rename and lock join the actions strip, and the turnover arrow goes (row 1172) ([`b888c6b`](https://github.com/JLRoper/agent-worktree-gui/commit/b888c6babdbf0a250f6284f51ce09cbd8bd77806))

### Docs & tests

- docs: render the changelog - 1120 releases ([`20b8077`](https://github.com/JLRoper/agent-worktree-gui/commit/20b8077a2f1646490d4d80c08f93af6000b3b0c1))
- docs(reports): the worktree row actions report (row 1172) ([`1de4269`](https://github.com/JLRoper/agent-worktree-gui/commit/1de4269565440ec5f40a207eff9d16fea9e783e1))

### Other

- chore: 3.2.0 - the version this landing carries ([`a11853d`](https://github.com/JLRoper/agent-worktree-gui/commit/a11853da7af2d15d98438e3487957440197f52f8))

## v3.1.5 — 2026-12-17 · 2 commits

[`5482a74`](https://github.com/JLRoper/agent-worktree-gui/commit/5482a7404330b58d3fe3e652030086122d87c766) · [compare v3.1.4...v3.1.5](https://github.com/JLRoper/agent-worktree-gui/compare/v3.1.4...v3.1.5)

### Docs & tests

- docs: render the changelog - 1119 releases ([`43e1260`](https://github.com/JLRoper/agent-worktree-gui/commit/43e126078b62234d52578f186d634df807da7645))
- test(gates): the chord gates measure Shift+Enter and the steer, and the parked fixture runs (row 1173) (#1299) ([`5482a74`](https://github.com/JLRoper/agent-worktree-gui/commit/5482a7404330b58d3fe3e652030086122d87c766))

## v3.1.4 — 2026-12-17 · 3 commits

[`c1596c6`](https://github.com/JLRoper/agent-worktree-gui/commit/c1596c6913f756b6437fc156d142892e8f2d5bef) · [compare v3.1.3...v3.1.4](https://github.com/JLRoper/agent-worktree-gui/compare/v3.1.3...v3.1.4)

### Fixed

- fix(app): the Ctrl+[ turns tier asks the fold book what a card draws (row 1169) ([`c926091`](https://github.com/JLRoper/agent-worktree-gui/commit/c926091d7a71ee5b3cfb0454a150aefdd5d0c27a))

### Docs & tests

- docs: render the changelog - 1118 releases ([`a3eb28e`](https://github.com/JLRoper/agent-worktree-gui/commit/a3eb28ec959a7497cedb830be2f3fa0a1047ff23))

### Other

- chore: 3.1.4 - the version this landing carries ([`c1596c6`](https://github.com/JLRoper/agent-worktree-gui/commit/c1596c6913f756b6437fc156d142892e8f2d5bef))

## v3.1.3 — 2026-12-17 · 4 commits

[`1f52507`](https://github.com/JLRoper/agent-worktree-gui/commit/1f52507e322ad006094e34f47bab2431676d567d) · [compare v3.1.1...v3.1.3](https://github.com/JLRoper/agent-worktree-gui/compare/v3.1.1...v3.1.3)

### Fixed

- fix(console): a read-out queued reply leaves the card, count and all (row 1164) ([`3ff12fa`](https://github.com/JLRoper/agent-worktree-gui/commit/3ff12fa268789a93df3b10f69eee811f300e2a1f))

### Docs & tests

- docs: render the changelog - 1117 releases ([`b09e9db`](https://github.com/JLRoper/agent-worktree-gui/commit/b09e9db2624a0f17bbb6fa85feb71a048f20638c))
- test(queue): the clarify-reask harness carries the press's own record id (row 1164) ([`39ddb95`](https://github.com/JLRoper/agent-worktree-gui/commit/39ddb956d1e5ee4f317f40c45361e1ce291822cc))

### Other

- chore: 3.1.3 - the version this landing carries ([`1f52507`](https://github.com/JLRoper/agent-worktree-gui/commit/1f52507e322ad006094e34f47bab2431676d567d))

## v3.1.1 — 2026-12-17 · 2 commits

[`79852c1`](https://github.com/JLRoper/agent-worktree-gui/commit/79852c1ec9834c378fe51c0944ef6150737c7ad4) · [compare v3.1.0...v3.1.1](https://github.com/JLRoper/agent-worktree-gui/compare/v3.1.0...v3.1.1)

### Added

- feat(turns): a turn another assistant delivered wears that seat's chip (row 1171) (#1296) ([`79852c1`](https://github.com/JLRoper/agent-worktree-gui/commit/79852c1ec9834c378fe51c0944ef6150737c7ad4))

### Docs & tests

- docs: render the changelog - 1116 releases ([`e8a8a26`](https://github.com/JLRoper/agent-worktree-gui/commit/e8a8a26e82e3e15a0c5171fafcdfcfa3e18f9be2))

## v3.1.0 — 2026-12-17 · 2 commits

[`7a71273`](https://github.com/JLRoper/agent-worktree-gui/commit/7a712731bbbc922a9d4cc4e929089f94629aee6e) · [compare v3.0.2...v3.1.0](https://github.com/JLRoper/agent-worktree-gui/compare/v3.0.2...v3.1.0)

### Added

- feat(panel): collisions read red, never Clarify's violet (row 1170) ([`decf79e`](https://github.com/JLRoper/agent-worktree-gui/commit/decf79eebab0c714b401b141aa2e5ce7531d488d))

### Other

- chore: 3.1.0 - the version this landing carries ([`7a71273`](https://github.com/JLRoper/agent-worktree-gui/commit/7a712731bbbc922a9d4cc4e929089f94629aee6e))

## v3.0.2 — 2026-12-17 · 3 commits

[`7530853`](https://github.com/JLRoper/agent-worktree-gui/commit/753085375136897a55a0835f2744a568bb556f31) · [compare v3.0.1...v3.0.2](https://github.com/JLRoper/agent-worktree-gui/compare/v3.0.1...v3.0.2)

### Fixed

- fix(assistant): a TO to an assistant's own thread goes through the say door (row 1161) ([`6e130b7`](https://github.com/JLRoper/agent-worktree-gui/commit/6e130b77e068000316ff1b2aa513464201b1dc0c))

### Docs & tests

- docs: render the changelog - 1114 releases ([`13ce164`](https://github.com/JLRoper/agent-worktree-gui/commit/13ce1649b50865bf4dfa1671ab515ad179e452d8))

### Other

- chore: 3.0.2 - the version this landing carries ([`7530853`](https://github.com/JLRoper/agent-worktree-gui/commit/753085375136897a55a0835f2744a568bb556f31))

## v3.0.1 — 2026-12-17 · 3 commits

[`749691e`](https://github.com/JLRoper/agent-worktree-gui/commit/749691ebd11652bdfa7401146b29b32e9801baa6) · [compare v3.0.0...v3.0.1](https://github.com/JLRoper/agent-worktree-gui/compare/v3.0.0...v3.0.1)

### Docs & tests

- docs: render the changelog - 1112 releases ([`a216d2f`](https://github.com/JLRoper/agent-worktree-gui/commit/a216d2ff72fe75f1a4d8a17a9dff056cf6171ae8))
- docs: render the changelog - 1113 releases ([`64458e4`](https://github.com/JLRoper/agent-worktree-gui/commit/64458e4eab9b0cee185759a546eeae3f1760a68c))
- docs: the row-1158 favicon report's digest stops tripping the shape gate (row 1167) (#1293) ([`749691e`](https://github.com/JLRoper/agent-worktree-gui/commit/749691ebd11652bdfa7401146b29b32e9801baa6))

## v3.0.0 — 2026-12-17 · 1 commit

[`5508af4`](https://github.com/JLRoper/agent-worktree-gui/commit/5508af40e216c5aaf5d0fac68c17fd4dec73646b) · [compare v2.35.1...v3.0.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.35.1...v3.0.0)

### Added

- feat(console): Ctrl+Enter steers the live turn again, on the Steer button's own path (row 1165) ([`5508af4`](https://github.com/JLRoper/agent-worktree-gui/commit/5508af40e216c5aaf5d0fac68c17fd4dec73646b))

## v2.35.1 — 2026-12-17 · 2 commits

[`fbb59a9`](https://github.com/JLRoper/agent-worktree-gui/commit/fbb59a943889e4ce7982b8e9ef7b8509d21517e8) · [compare v2.35.0...v2.35.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.35.0...v2.35.1)

### Fixed

- fix(tests): name wakeTimes in the profile literal, and repair #1's charter state (row 1168) (#1291) ([`fbb59a9`](https://github.com/JLRoper/agent-worktree-gui/commit/fbb59a943889e4ce7982b8e9ef7b8509d21517e8))

### Docs & tests

- docs: render the changelog - 1111 releases ([`4b20d17`](https://github.com/JLRoper/agent-worktree-gui/commit/4b20d177047dd027868099bb0ffc070aba973b54))

## v2.35.0 — 2026-12-17 · 3 commits

[`44756bf`](https://github.com/JLRoper/agent-worktree-gui/commit/44756bfff44c3e4cf8c1d6ac780e8ee47e22ab9e) · [compare v2.34.0...v2.35.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.34.0...v2.35.0)

### Added

- feat(panel): a turn the panel woke stays folded until the reader opens it ([`de4842e`](https://github.com/JLRoper/agent-worktree-gui/commit/de4842e0b048743eb9015d9584f06ae8f023394a))

### Docs & tests

- docs: render the changelog - 1110 releases ([`103b901`](https://github.com/JLRoper/agent-worktree-gui/commit/103b901d46606ab460196d075424c94d98b36857))

### Other

- chore: 2.35.0 - the version this landing carries ([`44756bf`](https://github.com/JLRoper/agent-worktree-gui/commit/44756bfff44c3e4cf8c1d6ac780e8ee47e22ab9e))

## v2.34.0 — 2026-12-17 · 2 commits

[`71135da`](https://github.com/JLRoper/agent-worktree-gui/commit/71135da0fe973b5ce9529edec70775a0627ea5db) · [compare v2.32.1...v2.34.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.32.1...v2.34.0)

### Added

- feat(panel): the cut book and the parent book forget what is dead (row 1161) (#1289) ([`71135da`](https://github.com/JLRoper/agent-worktree-gui/commit/71135da0fe973b5ce9529edec70775a0627ea5db))

### Docs & tests

- docs: render the changelog - 1109 releases ([`023e970`](https://github.com/JLRoper/agent-worktree-gui/commit/023e970223c225c9da3fa383d22340c60a441f6b))

## v2.32.1 — 2026-12-17 · 2 commits

[`74a5531`](https://github.com/JLRoper/agent-worktree-gui/commit/74a553152521898f12dcae76a5f849a976f24306) · [compare v2.32.0...v2.32.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.32.0...v2.32.1)

### Fixed

- fix(test): the five red sweep-backoff cases open the door their clock belongs to (row 1162) (#1288) ([`74a5531`](https://github.com/JLRoper/agent-worktree-gui/commit/74a553152521898f12dcae76a5f849a976f24306))

### Docs & tests

- docs: render the changelog - 1108 releases ([`cdf5ec7`](https://github.com/JLRoper/agent-worktree-gui/commit/cdf5ec757b81fe614ffb00b481704074295882d6))

## v2.32.0 — 2026-12-17 · 3 commits

[`f01ee9d`](https://github.com/JLRoper/agent-worktree-gui/commit/f01ee9d2dc098fc83908d99e9463f35029d00496) · [compare v2.31.1...v2.32.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.31.1...v2.32.0)

### Added

- feat(clarify): the closed card carries the re-ask, and a re-ask folds it to one line ([`fdbc256`](https://github.com/JLRoper/agent-worktree-gui/commit/fdbc256b7d50fc92f76be6a60138d1d7af071e7c))

### Docs & tests

- docs: render the changelog - 1107 releases ([`e8ae817`](https://github.com/JLRoper/agent-worktree-gui/commit/e8ae81775ce3971dd4b500b6e28129c5aad08c22))

### Other

- chore: 2.32.0 - the version this landing carries ([`f01ee9d`](https://github.com/JLRoper/agent-worktree-gui/commit/f01ee9d2dc098fc83908d99e9463f35029d00496))

## v2.31.1 — 2026-12-17 · 3 commits

[`c3dcc17`](https://github.com/JLRoper/agent-worktree-gui/commit/c3dcc17884048df840de38f43af76a59679e2827) · [compare v2.31.0...v2.31.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.31.0...v2.31.1)

### Added

- feat(board): the reclassifying chip folds into the tally bar as a clear pending share (row 1159) ([`eed3bcd`](https://github.com/JLRoper/agent-worktree-gui/commit/eed3bcd8be6c4d27ca2138874af540b6479ffa33))

### Docs & tests

- docs: render the changelog - 1106 releases ([`9b9917c`](https://github.com/JLRoper/agent-worktree-gui/commit/9b9917c80cd8d07018408f642d30d25cd7f3643e))

### Other

- chore: 2.31.1 - the version this landing carries ([`c3dcc17`](https://github.com/JLRoper/agent-worktree-gui/commit/c3dcc17884048df840de38f43af76a59679e2827))

## v2.31.0 — 2026-12-17 · 2 commits

[`ba1d41d`](https://github.com/JLRoper/agent-worktree-gui/commit/ba1d41d6747d012fb3f9b6a2042544a3b53dcc29) · [compare v2.30.6...v2.31.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.6...v2.31.0)

### Added

- feat(panel): serve the worktree-fork favicon from the page head (2.31.0) (#1285) ([`ba1d41d`](https://github.com/JLRoper/agent-worktree-gui/commit/ba1d41d6747d012fb3f9b6a2042544a3b53dcc29))

### Docs & tests

- docs: render the changelog - 1105 releases ([`b205309`](https://github.com/JLRoper/agent-worktree-gui/commit/b20530924a065b4eb880cf538c401c538ab86ad1))

## v2.30.6 — 2026-12-16 · 2 commits

[`24bdf52`](https://github.com/JLRoper/agent-worktree-gui/commit/24bdf52f1764bb44d2791b881b4503a8e3e75ffc) · [compare v2.30.5...v2.30.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.5...v2.30.6)

### Fixed

- fix(assistant): a rebuilt turn card carries the turns it drew identically ([`24bdf52`](https://github.com/JLRoper/agent-worktree-gui/commit/24bdf52f1764bb44d2791b881b4503a8e3e75ffc))

### Docs & tests

- docs: render the changelog - 1104 releases ([`c2c0e08`](https://github.com/JLRoper/agent-worktree-gui/commit/c2c0e08b996a79101674b722e9a9c14b2d32dac5))

## v2.30.5 — 2026-12-16 · 2 commits

[`630a3e6`](https://github.com/JLRoper/agent-worktree-gui/commit/630a3e6061c797db75f8d41cd5623a2792ed1dd9) · [compare v2.30.4...v2.30.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.4...v2.30.5)

### Fixed

- fix(scheduler): cached boot stamps lastScanAt so the freshness floor stops re-scanning recent repos after restart (#1282) ([`630a3e6`](https://github.com/JLRoper/agent-worktree-gui/commit/630a3e6061c797db75f8d41cd5623a2792ed1dd9))

### Docs & tests

- docs: render the changelog - 1103 releases ([`d4dfdf8`](https://github.com/JLRoper/agent-worktree-gui/commit/d4dfdf8c0e9bc25e7a2d5d0059bdc0e68a727d00))

## v2.30.4 — 2026-12-16 · 3 commits

[`753a401`](https://github.com/JLRoper/agent-worktree-gui/commit/753a401658d10f79c30b9fca7b059dad59d6d040) · [compare v2.30.3...v2.30.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.3...v2.30.4)

### Fixed

- fix(board): queue a project event's section rebuild, one project a frame ([`419572b`](https://github.com/JLRoper/agent-worktree-gui/commit/419572b7510d642139869e64fbccd83888d75970))

### Docs & tests

- docs: render the changelog - 1102 releases ([`0645963`](https://github.com/JLRoper/agent-worktree-gui/commit/06459634ff1f0e01d27d42a6d7625cf120d69d27))

### Other

- chore: 2.30.4 - the version this landing carries ([`753a401`](https://github.com/JLRoper/agent-worktree-gui/commit/753a401658d10f79c30b9fca7b059dad59d6d040))

## v2.30.3 — 2026-12-16 · 3 commits

[`3884d39`](https://github.com/JLRoper/agent-worktree-gui/commit/3884d395c46346e78e27155c515bcfc2bd2ec8b1) · [compare v2.30.2...v2.30.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.2...v2.30.3)

### Fixed

- fix(board): yield the row flush at 8 ms a frame instead of draining a batch in one task ([`295b79e`](https://github.com/JLRoper/agent-worktree-gui/commit/295b79e8ac392152ee2f09961a93f0b092ada950))

### Docs & tests

- docs: render the changelog - 1101 releases ([`b99876f`](https://github.com/JLRoper/agent-worktree-gui/commit/b99876f4d8bd85b483a505e6332de6353045dec1))

### Other

- chore: 2.30.3 - the version this landing carries ([`3884d39`](https://github.com/JLRoper/agent-worktree-gui/commit/3884d395c46346e78e27155c515bcfc2bd2ec8b1))

## v2.30.2 — 2026-12-16 · 2 commits

[`57747d0`](https://github.com/JLRoper/agent-worktree-gui/commit/57747d0dd73751ad206ea46252fc1d34db89af2d) · [compare v2.30.1...v2.30.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.1...v2.30.2)

### Docs & tests

- docs: render the changelog - 1100 releases ([`3a0e627`](https://github.com/JLRoper/agent-worktree-gui/commit/3a0e627c293d39a55ac9d02db7ca2dc11c1779d9))
- docs(reports): the three naked digit runs are epoch stamps, written in threes (row 1153) ([`57747d0`](https://github.com/JLRoper/agent-worktree-gui/commit/57747d0dd73751ad206ea46252fc1d34db89af2d))

## v2.30.1 — 2026-12-16 · 3 commits

[`0abc879`](https://github.com/JLRoper/agent-worktree-gui/commit/0abc8798b7321a3cbaee47aa5e124e3fe0f34bf6) · [compare v2.30.0...v2.30.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.30.0...v2.30.1)

### Docs & tests

- docs: render the changelog - 1099 releases ([`3a2e0b0`](https://github.com/JLRoper/agent-worktree-gui/commit/3a2e0b06062add59319370a3dabda87f0ee5d1b4))
- test(reports): name the host ignore face in reports-route's header (row 1152) ([`4efef31`](https://github.com/JLRoper/agent-worktree-gui/commit/4efef31462623262214264b291cb9f0b0ec161dc))

### Other

- chore: 2.30.1 - the version this landing carries ([`0abc879`](https://github.com/JLRoper/agent-worktree-gui/commit/0abc8798b7321a3cbaee47aa5e124e3fe0f34bf6))

## v2.30.0 — 2026-12-16 · 6 commits

[`66dee9e`](https://github.com/JLRoper/agent-worktree-gui/commit/66dee9e720fbdeb52014ada2b183becef87f8622) · [compare v2.29.1...v2.30.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.29.1...v2.30.0)

### Added

- feat(test:changed): reap the sandbox panels a killed run left, before the set is chosen ([`67142e6`](https://github.com/JLRoper/agent-worktree-gui/commit/67142e65682304de3590550200ae1a9a7281f421))

### Fixed

- fix(panel): two reds main carried, cherry-picked onto 2.29.0 ([`f986adc`](https://github.com/JLRoper/agent-worktree-gui/commit/f986adc2b774d7178faeb44c4bcfa9c95b629be6))

### Docs & tests

- test(permissions): keep the fixtures free of machine paths ([`d8214f0`](https://github.com/JLRoper/agent-worktree-gui/commit/d8214f04928459400050e4b57fc43c38007511e3))
- docs: render the changelog - 1098 releases ([`d2ae9f2`](https://github.com/JLRoper/agent-worktree-gui/commit/d2ae9f2c00fec043e5ed6f225cf5bae446f30620))
- docs(reports): the landing record for row 1142's option 2, at 2.30.0 ([`51886f4`](https://github.com/JLRoper/agent-worktree-gui/commit/51886f45ee7be477561fea7fb2a82618511c677e))

### Other

- chore: 2.30.0 - the version this landing carries ([`66dee9e`](https://github.com/JLRoper/agent-worktree-gui/commit/66dee9e720fbdeb52014ada2b183becef87f8622))

## v2.29.1 — 2026-12-16 · 2 commits

[`032956c`](https://github.com/JLRoper/agent-worktree-gui/commit/032956c6615bf66d802bc63a7e8306a5dc14ed7b) · [compare v2.29.0...v2.29.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.29.0...v2.29.1)

### Fixed

- fix(permissions): an expired row's press lands, and carries a Re-ask ([`032956c`](https://github.com/JLRoper/agent-worktree-gui/commit/032956c6615bf66d802bc63a7e8306a5dc14ed7b))

### Docs & tests

- docs: render the changelog - 1097 releases ([`8f94d32`](https://github.com/JLRoper/agent-worktree-gui/commit/8f94d32bfd15ac63695778f3726eb5d582f4fa2d))

## v2.29.0 — 2026-12-16 · 3 commits

[`86302f7`](https://github.com/JLRoper/agent-worktree-gui/commit/86302f7fa9d53797d7e9a2b9009b700b08efb735) · [compare v2.28.4...v2.29.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.28.4...v2.29.0)

### Added

- feat(board): the coloured tally bar closes the project row's chip group (row 1148) ([`41cf9a2`](https://github.com/JLRoper/agent-worktree-gui/commit/41cf9a29025afe5efc99fee7709db17e5eef0265))

### Docs & tests

- docs: render the changelog - 1096 releases ([`5bd6f91`](https://github.com/JLRoper/agent-worktree-gui/commit/5bd6f91f8fa569ab96a6ed97b4d4228d87416e82))

### Other

- chore: 2.29.0 - the version this landing carries ([`86302f7`](https://github.com/JLRoper/agent-worktree-gui/commit/86302f7fa9d53797d7e9a2b9009b700b08efb735))

## v2.28.4 — 2026-12-16 · 4 commits

[`89f19f0`](https://github.com/JLRoper/agent-worktree-gui/commit/89f19f0a15a3b8f636c49fb13b82e8a1f0bccfdf) · [compare v2.28.3...v2.28.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.28.3...v2.28.4)

### Fixed

- fix(pipelines): a stage cut asks no KIND, and two verify tools measure today's panel (row 1147) ([`5eadcf8`](https://github.com/JLRoper/agent-worktree-gui/commit/5eadcf898205112f0eae1cf36d478a5c8427abab))

### Docs & tests

- docs: render the changelog - 1095 releases ([`fd2e203`](https://github.com/JLRoper/agent-worktree-gui/commit/fd2e203d6a684e6ceae7cbb9ad21e005b1c3d761))
- docs: render the changelog - 1095 releases ([`6cb7436`](https://github.com/JLRoper/agent-worktree-gui/commit/6cb74365f7117dac7632dd85712af39d598e92ea))

### Other

- chore: 2.28.4 - the version this landing carries ([`89f19f0`](https://github.com/JLRoper/agent-worktree-gui/commit/89f19f0a15a3b8f636c49fb13b82e8a1f0bccfdf))

## v2.28.3 — 2026-12-16 · 2 commits

[`2e0331e`](https://github.com/JLRoper/agent-worktree-gui/commit/2e0331e660708b44601e5da15d4f4c3f187d3e55) · [compare v2.28.2...v2.28.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.28.2...v2.28.3)

### Fixed

- fix(tests): a fixture's git is a git nobody configured (row 1145) ([`2e0331e`](https://github.com/JLRoper/agent-worktree-gui/commit/2e0331e660708b44601e5da15d4f4c3f187d3e55))

### Docs & tests

- docs: render the changelog - 1094 releases ([`9f042ed`](https://github.com/JLRoper/agent-worktree-gui/commit/9f042ed6ef55e3366b89634a7eccac8f2c69aad5))

## v2.28.2 — 2026-12-16 · 3 commits

[`b750154`](https://github.com/JLRoper/agent-worktree-gui/commit/b75015435f64ce71eb1a57087b551fb975bbd42e) · [compare v2.28.1...v2.28.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.28.1...v2.28.2)

### Fixed

- fix(spawn-check): the pre-flight runs the cut's file-overlap test, so a row it refuses cannot read ok ([`e5e4aaa`](https://github.com/JLRoper/agent-worktree-gui/commit/e5e4aaaef8c0f35f32b560fbabe9d1caa58ac283))

### Docs & tests

- docs: render the changelog - 1093 releases ([`e9da201`](https://github.com/JLRoper/agent-worktree-gui/commit/e9da2010724ccbf8e2d01fed453a50f9181e8d9f))

### Other

- chore: 2.28.2 - the version this landing carries ([`b750154`](https://github.com/JLRoper/agent-worktree-gui/commit/b75015435f64ce71eb1a57087b551fb975bbd42e))

## v2.28.1 — 2026-12-16 · 2 commits

[`92feb30`](https://github.com/JLRoper/agent-worktree-gui/commit/92feb30549a9f0c3ba3e0827bec3036d1dcac15b) · [compare v2.28.0...v2.28.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.28.0...v2.28.1)

### Added

- feat(panel): a project's four count chips are one tally bar, and one attention chip (row 1139) ([`92feb30`](https://github.com/JLRoper/agent-worktree-gui/commit/92feb30549a9f0c3ba3e0827bec3036d1dcac15b))

### Docs & tests

- docs: render the changelog - 1092 releases ([`32e25ea`](https://github.com/JLRoper/agent-worktree-gui/commit/32e25ead2f90e97ac4bd0b6ef42c6c053fbbe5a7))

## v2.28.0 — 2026-12-16 · 3 commits

[`2ec713c`](https://github.com/JLRoper/agent-worktree-gui/commit/2ec713c20d6497aab288c03288568d1ff4189977) · [compare v2.27.13...v2.28.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.13...v2.28.0)

### Added

- feat(initiatives): the four card controls move into the card's head (row 1138) ([`3a77770`](https://github.com/JLRoper/agent-worktree-gui/commit/3a777700e99f50ae72d2b3e558ac2fb3cb3d9c43))

### Docs & tests

- docs: render the changelog - 1091 releases ([`cafcc72`](https://github.com/JLRoper/agent-worktree-gui/commit/cafcc723daa1d18ee7e5050b68c13f8da4387c5c))

### Other

- chore: 2.28.0 - the version this landing carries ([`2ec713c`](https://github.com/JLRoper/agent-worktree-gui/commit/2ec713c20d6497aab288c03288568d1ff4189977))

## v2.27.13 — 2026-12-16 · 3 commits

[`3d7564a`](https://github.com/JLRoper/agent-worktree-gui/commit/3d7564ab3b1296320816d904a16cbb525738ac57) · [compare v2.27.12...v2.27.13](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.12...v2.27.13)

### Docs & tests

- docs: render the changelog - 1090 releases ([`83ae7ef`](https://github.com/JLRoper/agent-worktree-gui/commit/83ae7eff4bf1f5ac80ae1406f9629e2b2d49fe40))
- test(panel): the root refusal carries implementation-at-root, not spawn-failed (row 1040) ([`72dcb05`](https://github.com/JLRoper/agent-worktree-gui/commit/72dcb0594f5747bb8f04c22b7da3cf508044492e))

### Other

- chore: 2.27.13 - the version this landing carries ([`3d7564a`](https://github.com/JLRoper/agent-worktree-gui/commit/3d7564ab3b1296320816d904a16cbb525738ac57))

## v2.27.12 — 2026-12-16 · 3 commits

[`c466588`](https://github.com/JLRoper/agent-worktree-gui/commit/c4665884dc67028b160a5a8ac0b8d52162ad3ea6) · [compare v2.27.11...v2.27.12](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.11...v2.27.12)

### Fixed

- fix(panel): a row-kind mismatch refuses by name, not as a cut that found no job (row 1038) ([`cf1a0ef`](https://github.com/JLRoper/agent-worktree-gui/commit/cf1a0ef91718a791c095ffe76585fd74da92352b))

### Docs & tests

- docs: render the changelog - 1089 releases ([`0d09a3e`](https://github.com/JLRoper/agent-worktree-gui/commit/0d09a3eed9bc76850a249cda5c5003e924678c23))

### Other

- chore: 2.27.12 - the version this landing carries ([`c466588`](https://github.com/JLRoper/agent-worktree-gui/commit/c4665884dc67028b160a5a8ac0b8d52162ad3ea6))

## v2.27.11 — 2026-12-15 · 3 commits

[`24caf17`](https://github.com/JLRoper/agent-worktree-gui/commit/24caf17113ce384243d9641830dc528b6d8d33eb) · [compare v2.27.10...v2.27.11](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.10...v2.27.11)

### Fixed

- fix(panel): a one-call turn's head says "(1 call)", not "(1 calls)" (row 1137) ([`17fbc51`](https://github.com/JLRoper/agent-worktree-gui/commit/17fbc5189eb9950a58273d0f6997f3c2643385b5))

### Docs & tests

- docs: render the changelog - 1088 releases ([`691183b`](https://github.com/JLRoper/agent-worktree-gui/commit/691183bd09d5ba935505545bbe7ee734342d1566))

### Other

- chore: 2.27.11 - the version this landing carries ([`24caf17`](https://github.com/JLRoper/agent-worktree-gui/commit/24caf17113ce384243d9641830dc528b6d8d33eb))

## v2.27.10 — 2026-12-15 · 5 commits

[`faeb834`](https://github.com/JLRoper/agent-worktree-gui/commit/faeb834a300981e9875b0920dff7c101a4593698) · [compare v2.27.9...v2.27.10](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.9...v2.27.10)

### Fixed

- fix(test): the landing gate's two bounds sat below what its own landings cost (row 1136) ([`4ee50a5`](https://github.com/JLRoper/agent-worktree-gui/commit/4ee50a57d9e43a536e33a6afc4589be0c763f62e))

### Docs & tests

- docs(reports): measure the row at the version it lands on, and claim nothing the suite did not finish ([`74c7f95`](https://github.com/JLRoper/agent-worktree-gui/commit/74c7f9558daf5372ef40c76faa9111badfac5e87))
- docs: render the changelog - 1087 releases ([`3ba5a32`](https://github.com/JLRoper/agent-worktree-gui/commit/3ba5a3274161fc39a612cd7a7225f3931b22a5ce))
- docs(reports): the 8-wide numbers the landing gate's bounds now sit above (row 1136) ([`a8909da`](https://github.com/JLRoper/agent-worktree-gui/commit/a8909da9613f0b4587bc1b1cbffde8c33d1b7138))

### Other

- chore: 2.27.10 - the version this landing carries ([`faeb834`](https://github.com/JLRoper/agent-worktree-gui/commit/faeb834a300981e9875b0920dff7c101a4593698))

## v2.27.9 — 2026-12-15 · 3 commits

[`62c724d`](https://github.com/JLRoper/agent-worktree-gui/commit/62c724dddaf140863466b8cb338a774c717ac57a) · [compare v2.27.8...v2.27.9](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.8...v2.27.9)

### Fixed

- fix(panel): a one-call turn's growth is the move it made, not its whole prompt (row 1132) ([`2df82c8`](https://github.com/JLRoper/agent-worktree-gui/commit/2df82c80755e972f0a8405995388bbcd40b513b9))

### Docs & tests

- docs: render the changelog - 1086 releases ([`a1a5a51`](https://github.com/JLRoper/agent-worktree-gui/commit/a1a5a5170392972585ff91365ddc57fc144f75b6))

### Other

- chore: 2.27.9 - the version this landing carries ([`62c724d`](https://github.com/JLRoper/agent-worktree-gui/commit/62c724dddaf140863466b8cb338a774c717ac57a))

## v2.27.8 — 2026-12-15 · 3 commits

[`cf0c447`](https://github.com/JLRoper/agent-worktree-gui/commit/cf0c4477d43fc14108b7f640655ef7b4093cc82c) · [compare v2.27.7...v2.27.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.7...v2.27.8)

### Docs & tests

- docs: render the changelog - 1085 releases ([`3e760cd`](https://github.com/JLRoper/agent-worktree-gui/commit/3e760cd2b0081d1e9959b96fffad48da6a3301dd))

### Other

- Read the turn head's span as the shape it emits, not a bare needle ([`f85975d`](https://github.com/JLRoper/agent-worktree-gui/commit/f85975dc1b40c581d0827bfba0ad15c537b9ffa4))
- chore: 2.27.8 - the version this landing carries ([`cf0c447`](https://github.com/JLRoper/agent-worktree-gui/commit/cf0c4477d43fc14108b7f640655ef7b4093cc82c))

## v2.27.7 — 2026-12-15 · 3 commits

[`9f80bb4`](https://github.com/JLRoper/agent-worktree-gui/commit/9f80bb403aa22a5f5d1a2077b8aaf1c95cd7d466) · [compare v2.27.5...v2.27.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.5...v2.27.7)

### Fixed

- fix(test): the clarify expiry gate is wired, not a second rumour (row 1131) ([`76a5895`](https://github.com/JLRoper/agent-worktree-gui/commit/76a58953f7f2ddffbdcd4203ae670a1eca1948d4))

### Docs & tests

- docs: render the changelog - 1084 releases ([`91d5753`](https://github.com/JLRoper/agent-worktree-gui/commit/91d5753c1c633d7b32e17dd9dbf7b2197c604b73))

### Other

- chore: 2.27.7 - the version this landing carries ([`9f80bb4`](https://github.com/JLRoper/agent-worktree-gui/commit/9f80bb403aa22a5f5d1a2077b8aaf1c95cd7d466))

## v2.27.5 — 2026-12-15 · 4 commits

[`7041ca4`](https://github.com/JLRoper/agent-worktree-gui/commit/7041ca456259b43148b9e70046c3d371e299ac71) · [compare v2.27.4...v2.27.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.4...v2.27.5)

### Fixed

- fix(panel): a handover that dies is held, named and respawned, not left to the watchdog (row 1125) ([`9d03e3f`](https://github.com/JLRoper/agent-worktree-gui/commit/9d03e3fdcf4402adefba29403ca1e80f0fb699a0))

### Docs & tests

- docs: the build-http cache case measured order-independent at 2.27.4 ([`2b2bff7`](https://github.com/JLRoper/agent-worktree-gui/commit/2b2bff75965447e49e51545d49be48602e0a8b13))
- docs: render the changelog - 1083 releases ([`f6e20c7`](https://github.com/JLRoper/agent-worktree-gui/commit/f6e20c726b1fab7e43f637ac26ba3b9eb44d9518))

### Other

- chore: 2.27.5 - the version this landing carries ([`7041ca4`](https://github.com/JLRoper/agent-worktree-gui/commit/7041ca456259b43148b9e70046c3d371e299ac71))

## v2.27.4 — 2026-12-15 · 3 commits

[`2f4c6cd`](https://github.com/JLRoper/agent-worktree-gui/commit/2f4c6cd1b2c111e87e83cd19c10403e61c4389b3) · [compare v2.27.3...v2.27.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.3...v2.27.4)

### Fixed

- fix(test): the build-http cache case stops flipping when a neighbour writes the checkout ([`8d81db1`](https://github.com/JLRoper/agent-worktree-gui/commit/8d81db1819c9ca55ea0f187a87119d42afb3ee23))

### Docs & tests

- docs: render the changelog - 1082 releases ([`77b3106`](https://github.com/JLRoper/agent-worktree-gui/commit/77b3106b45f7b7e39a8b0b95b4f18ccd12e593a7))

### Other

- chore: 2.27.4 - the version this landing carries ([`2f4c6cd`](https://github.com/JLRoper/agent-worktree-gui/commit/2f4c6cd1b2c111e87e83cd19c10403e61c4389b3))

## v2.27.3 — 2026-12-15 · 3 commits

[`0b947df`](https://github.com/JLRoper/agent-worktree-gui/commit/0b947df42c8bc2d3a1d6ffb88f822b8e2223056b) · [compare v2.27.2...v2.27.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.2...v2.27.3)

### Fixed

- fix(clarify): an expired card closes instead of printing approval_not_pending ([`7aee8d0`](https://github.com/JLRoper/agent-worktree-gui/commit/7aee8d04dba84bed76403acb458d093c3168ad78))

### Docs & tests

- docs: render the changelog - 1081 releases ([`3ac7719`](https://github.com/JLRoper/agent-worktree-gui/commit/3ac7719cadcdb386e176ca88f11767ade75a5158))

### Other

- chore: 2.27.3 ([`0b947df`](https://github.com/JLRoper/agent-worktree-gui/commit/0b947df42c8bc2d3a1d6ffb88f822b8e2223056b))

## v2.27.2 — 2026-12-15 · 3 commits

[`c08be57`](https://github.com/JLRoper/agent-worktree-gui/commit/c08be57eb0863be7b485a540ea2d7855fdb08c30) · [compare v2.27.1...v2.27.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.1...v2.27.2)

### Added

- feat: the turn head draws the session size first, then the growth, then the calls (row 1126) ([`d3096e4`](https://github.com/JLRoper/agent-worktree-gui/commit/d3096e43a0ce0ebe1eea11fe48965020d52aeb36))

### Docs & tests

- docs: render the changelog on main after the 2.27.1 landing (#1259) ([`6974b62`](https://github.com/JLRoper/agent-worktree-gui/commit/6974b629b93f6f23871b234a30361362a7075e88))

### Other

- chore: 2.27.2 - the version this landing carries ([`c08be57`](https://github.com/JLRoper/agent-worktree-gui/commit/c08be57eb0863be7b485a540ea2d7855fdb08c30))

## v2.27.1 — 2026-12-15 · 2 commits

[`92d4343`](https://github.com/JLRoper/agent-worktree-gui/commit/92d4343522d9404bc65ae226bb5b970c8179760b) · [compare v2.27.0...v2.27.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.27.0...v2.27.1)

### Fixed

- fix(console): a live clarify card is drawn inside its own turn (row 1122) (#1258) ([`92d4343`](https://github.com/JLRoper/agent-worktree-gui/commit/92d4343522d9404bc65ae226bb5b970c8179760b))

### Docs & tests

- docs: render the changelog - 1079 releases ([`590c468`](https://github.com/JLRoper/agent-worktree-gui/commit/590c46817cdbf61c1961ec5633704fda8d9d9c3f))

## v2.27.0 — 2026-12-15 · 2 commits

[`f2a0624`](https://github.com/JLRoper/agent-worktree-gui/commit/f2a06242cf34b63a1be59da5fbc113ab4afc7b48) · [compare v2.26.8...v2.27.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.8...v2.27.0)

### Added

- feat: the turn head shows the session size a turn ended at and its tool calls ([`f2a0624`](https://github.com/JLRoper/agent-worktree-gui/commit/f2a06242cf34b63a1be59da5fbc113ab4afc7b48))

### Docs & tests

- docs: render the changelog - 1078 releases ([`3a7dc4b`](https://github.com/JLRoper/agent-worktree-gui/commit/3a7dc4b6640c1b3a0da916e63ab3629642039768))

## v2.26.8 — 2026-12-15 · 2 commits

[`17b621c`](https://github.com/JLRoper/agent-worktree-gui/commit/17b621c9456834f6ed7c8690437f23941af1637d) · [compare v2.26.7...v2.26.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.7...v2.26.8)

### Fixed

- fix(deliverables): a file row's list re-reads the store, and the row names its task, thread and size (#1256) ([`17b621c`](https://github.com/JLRoper/agent-worktree-gui/commit/17b621c9456834f6ed7c8690437f23941af1637d))

### Docs & tests

- docs: render the changelog - 1077 releases ([`d49b2ce`](https://github.com/JLRoper/agent-worktree-gui/commit/d49b2ce31744f5e92c4206be1aeafdf37048740f))

## v2.26.7 — 2026-12-15 · 3 commits

[`1b4217c`](https://github.com/JLRoper/agent-worktree-gui/commit/1b4217c9c73420f179015f5bfd761da056a5eddf) · [compare v2.26.6...v2.26.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.6...v2.26.7)

### Fixed

- fix(queue): a refused row id says where that number really lives ([`40f0a94`](https://github.com/JLRoper/agent-worktree-gui/commit/40f0a94b9e9424a1d50117d068c7670ca8f4417b))

### Docs & tests

- docs: render the changelog - 1076 releases ([`d88f778`](https://github.com/JLRoper/agent-worktree-gui/commit/d88f778a9c9e0b7aa9540a6edf47e6dfab81534a))

### Other

- chore: 2.26.7 - the version this landing carries ([`1b4217c`](https://github.com/JLRoper/agent-worktree-gui/commit/1b4217c9c73420f179015f5bfd761da056a5eddf))

## v2.26.6 — 2026-12-15 · 3 commits

[`7506889`](https://github.com/JLRoper/agent-worktree-gui/commit/750688916a77dabd5cb277bc9565a55c891e9223) · [compare v2.26.5...v2.26.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.5...v2.26.6)

### Docs & tests

- docs: render the changelog - 1075 releases ([`3bd7bfb`](https://github.com/JLRoper/agent-worktree-gui/commit/3bd7bfb245146d1375bf22130df0597d31ff0423))
- test(console): the settled read is driven, not pinned by source adjacency ([`aee9142`](https://github.com/JLRoper/agent-worktree-gui/commit/aee914252be6608384112a5797d90f80c899fb92))

### Other

- chore: 2.26.6 - the version this landing carries ([`7506889`](https://github.com/JLRoper/agent-worktree-gui/commit/750688916a77dabd5cb277bc9565a55c891e9223))

## v2.26.5 — 2026-12-15 · 3 commits

[`1c1e479`](https://github.com/JLRoper/agent-worktree-gui/commit/1c1e47942d70d10e897a5dbd6f853e8c68c59c04) · [compare v2.26.4...v2.26.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.4...v2.26.5)

### Fixed

- fix(console): the call's argument reads the console's size, and the glyph cell grows with its glyph ([`41fdad9`](https://github.com/JLRoper/agent-worktree-gui/commit/41fdad9d71e7c69d668407b5aefaa70fe25db56d))

### Docs & tests

- docs: render the changelog - 1074 releases ([`75e093e`](https://github.com/JLRoper/agent-worktree-gui/commit/75e093e6dda90e81c976b63eca0cbffbe8cc2f54))

### Other

- chore: 2.26.5 - the version this landing carries ([`1c1e479`](https://github.com/JLRoper/agent-worktree-gui/commit/1c1e47942d70d10e897a5dbd6f853e8c68c59c04))

## v2.26.4 — 2026-12-15 · 3 commits

[`40a0cf0`](https://github.com/JLRoper/agent-worktree-gui/commit/40a0cf055835afa43e63341409c723395b2e6ddc) · [compare v2.26.3...v2.26.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.3...v2.26.4)

### Docs & tests

- docs: render the changelog - 1073 releases ([`b8bc898`](https://github.com/JLRoper/agent-worktree-gui/commit/b8bc898f980fdca6124756dd5797e3f1cc78955c))

### Other

- reaper: read the run's tree before a reap, and size the budget by kind ([`fa094c5`](https://github.com/JLRoper/agent-worktree-gui/commit/fa094c5b9d00541f4d2436b1dd4da23d0e6a60a3))
- chore: 2.26.4 - the version this landing carries ([`40a0cf0`](https://github.com/JLRoper/agent-worktree-gui/commit/40a0cf055835afa43e63341409c723395b2e6ddc))

## v2.26.3 — 2026-12-15 · 3 commits

[`ae02063`](https://github.com/JLRoper/agent-worktree-gui/commit/ae02063565b271d5030d97b057a56048b45ce974) · [compare v2.26.2...v2.26.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.2...v2.26.3)

### Docs & tests

- docs: render the changelog - 1072 releases ([`531edff`](https://github.com/JLRoper/agent-worktree-gui/commit/531edff28e8a6d192f7e606b020c7c503d0b593a))
- test(land-pr): split the landing gate so the fast half is a second ([`9d5190b`](https://github.com/JLRoper/agent-worktree-gui/commit/9d5190b6bfc295e877e0c9afb6bd54dcbf2ab6b1))

### Other

- chore: 2.26.3 - the version this landing carries ([`ae02063`](https://github.com/JLRoper/agent-worktree-gui/commit/ae02063565b271d5030d97b057a56048b45ce974))

## v2.26.2 — 2026-12-15 · 3 commits

[`f261b5c`](https://github.com/JLRoper/agent-worktree-gui/commit/f261b5ca87918efdfd63d149a145495619ac83da) · [compare v2.26.1...v2.26.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.1...v2.26.2)

### Docs & tests

- docs: render the changelog - 1071 releases ([`a86890f`](https://github.com/JLRoper/agent-worktree-gui/commit/a86890f3173e13eec6bc9bb65b40d24048359065))
- test(land-pr): make the gate run, print and fail loudly ([`ea0b880`](https://github.com/JLRoper/agent-worktree-gui/commit/ea0b880979555f59c73361a12fbb38ed2da10f8d))

### Other

- chore: 2.26.2 - the version this landing carries ([`f261b5c`](https://github.com/JLRoper/agent-worktree-gui/commit/f261b5ca87918efdfd63d149a145495619ac83da))

## v2.26.1 — 2026-12-15 · 4 commits

[`1a1a60d`](https://github.com/JLRoper/agent-worktree-gui/commit/1a1a60d99bd2223b9f63c1236cf0875cfa5ec13f) · [compare v2.26.0...v2.26.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.26.0...v2.26.1)

### Fixed

- fix(changelog): a wip salvage commit is never a release entry ([`ddcbd30`](https://github.com/JLRoper/agent-worktree-gui/commit/ddcbd301488ec922ea936b664a49b528a3a6eac0))
- fix(land-pr): fold a salvage commit into its successor before the merge ([`4084d2f`](https://github.com/JLRoper/agent-worktree-gui/commit/4084d2f879297674ad040aa1e1a8e3a0df0ceeaa))

### Docs & tests

- docs: render the changelog - 1070 releases ([`699654a`](https://github.com/JLRoper/agent-worktree-gui/commit/699654a2a94b3bf1533a91ce4d3481ebdd7e127a))

### Other

- chore: 2.26.1 - the version this landing carries ([`1a1a60d`](https://github.com/JLRoper/agent-worktree-gui/commit/1a1a60d99bd2223b9f63c1236cf0875cfa5ec13f))

## v2.26.0 — 2026-12-15 · 4 commits

[`7765ae5`](https://github.com/JLRoper/agent-worktree-gui/commit/7765ae52c3eccdbc665863b80c145b45979e399c) · [compare v2.25.0...v2.26.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.25.0...v2.26.0)

### Added

- feat(assistant): a daily wake clock per assistant, and one writer for the sweep fields ([`d4ff149`](https://github.com/JLRoper/agent-worktree-gui/commit/d4ff149b7930e13a4eee65594a8698e49de83fe8))

### Docs & tests

- docs: render the changelog - 1069 releases ([`65e0c91`](https://github.com/JLRoper/agent-worktree-gui/commit/65e0c91348b1d583ec24526c3c4e7634a38344a7))

### Other

- wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848 ([`8eadb8a`](https://github.com/JLRoper/agent-worktree-gui/commit/8eadb8aeaf9a217f98ac0ad88f9e7abdbf072c02))
- chore: 2.26.0 - the version this landing carries ([`7765ae5`](https://github.com/JLRoper/agent-worktree-gui/commit/7765ae52c3eccdbc665863b80c145b45979e399c))

## v2.25.0 — 2026-12-15 · 3 commits

[`1885ee5`](https://github.com/JLRoper/agent-worktree-gui/commit/1885ee5c4e40d4865322ffd76690fe5ff0531b6b) · [compare v2.24.1...v2.25.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.24.1...v2.25.0)

### Added

- feat(assistant): one clock on screen and a three-valued sweep ([`ca7e5c6`](https://github.com/JLRoper/agent-worktree-gui/commit/ca7e5c63e0fa713c64ae09d53ada11a73e53f5bf))

### Docs & tests

- docs: render the changelog - 1068 releases ([`21e46ea`](https://github.com/JLRoper/agent-worktree-gui/commit/21e46ea3bfeb7539d7cf36500794cbfb81cfe238))

### Other

- chore: 2.25.0 - the version this landing carries ([`1885ee5`](https://github.com/JLRoper/agent-worktree-gui/commit/1885ee5c4e40d4865322ffd76690fe5ff0531b6b))

## v2.24.1 — 2026-12-15 · 3 commits

[`d8f9e5f`](https://github.com/JLRoper/agent-worktree-gui/commit/d8f9e5fe6f3958fa6dad7c54edec3e73ed473113) · [compare v2.24.0...v2.24.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.24.0...v2.24.1)

### Fixed

- fix(assistant): a message from the reader resets the sweep window and wakes nothing ([`689395f`](https://github.com/JLRoper/agent-worktree-gui/commit/689395f4bce25de6e9d9f77da263f67a62527379))

### Docs & tests

- docs: render the changelog - 1067 releases ([`866feb2`](https://github.com/JLRoper/agent-worktree-gui/commit/866feb28070978b184c8be72871e5e90343dd880))

### Other

- chore: 2.24.1 - the version this landing carries ([`d8f9e5f`](https://github.com/JLRoper/agent-worktree-gui/commit/d8f9e5fe6f3958fa6dad7c54edec3e73ed473113))

## v2.24.0 — 2026-12-15 · 3 commits

[`6f71977`](https://github.com/JLRoper/agent-worktree-gui/commit/6f71977541dcc7448843dbdcf6b52a51410c3631) · [compare v2.23.12...v2.24.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.12...v2.24.0)

### Added

- feat(assistant): the queue sweep backs off when it finds nothing, and the reader resets it ([`6d591ed`](https://github.com/JLRoper/agent-worktree-gui/commit/6d591edd98683c72d557949c205010bd2cbf262d))

### Docs & tests

- docs: render the changelog - 1066 releases ([`0e2c18b`](https://github.com/JLRoper/agent-worktree-gui/commit/0e2c18b54d1a23d83ff047674b6778149a2dc378))

### Other

- chore: 2.24.0 - the version this landing carries ([`6f71977`](https://github.com/JLRoper/agent-worktree-gui/commit/6f71977541dcc7448843dbdcf6b52a51410c3631))

## v2.23.12 — 2026-12-14 · 3 commits

[`5cdba00`](https://github.com/JLRoper/agent-worktree-gui/commit/5cdba00b6ede31849264855f20375786ff14d404) · [compare v2.23.11...v2.23.12](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.11...v2.23.12)

### Changed

- refactor(turns): the question card leaves app.js for its own module ([`10f3f93`](https://github.com/JLRoper/agent-worktree-gui/commit/10f3f9361c0fb32c8df6533f774ca64bef2731f6))

### Docs & tests

- docs: render the changelog - 1065 releases ([`dfd3d0c`](https://github.com/JLRoper/agent-worktree-gui/commit/dfd3d0cc65a7b20b75ec3a64ed8dcedfce574234))

### Other

- chore: 2.23.12 - the version this landing carries ([`5cdba00`](https://github.com/JLRoper/agent-worktree-gui/commit/5cdba00b6ede31849264855f20375786ff14d404))

## v2.23.11 — 2026-12-14 · 4 commits

[`e23a4a6`](https://github.com/JLRoper/agent-worktree-gui/commit/e23a4a6cef54a2a3a0f148b641603e1647dd4901) · [compare v2.23.10...v2.23.11](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.10...v2.23.11)

### Fixed

- fix(steer): a run that repeats one tool call steers itself at the third repeat ([`94459d6`](https://github.com/JLRoper/agent-worktree-gui/commit/94459d63a9360f1fe2ddf6b7cbebe3b4f362ce19))

### Docs & tests

- docs: render the changelog - 1064 releases ([`aef3efe`](https://github.com/JLRoper/agent-worktree-gui/commit/aef3efe2f8366420f94d2788608b7bcf50059979))

### Other

- chore: allow the clarify double draw report's measured store path ([`7937104`](https://github.com/JLRoper/agent-worktree-gui/commit/79371043ebfc96129800a622b945801405f866e4))
- chore: 2.23.11 - the version this landing carries ([`e23a4a6`](https://github.com/JLRoper/agent-worktree-gui/commit/e23a4a6cef54a2a3a0f148b641603e1647dd4901))

## v2.23.10 — 2026-12-14 · 4 commits

[`ace1ae1`](https://github.com/JLRoper/agent-worktree-gui/commit/ace1ae1af7f6c397d1c4cb8fd0984cb2e84d3a61) · [compare v2.23.9...v2.23.10](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.9...v2.23.10)

### Fixed

- fix(clarify): fold the store copy against the turn that drew it ([`a66d29f`](https://github.com/JLRoper/agent-worktree-gui/commit/a66d29f8e3f329d985da8368f6520cb376a5898f))

### Docs & tests

- docs: render the changelog - 1063 releases ([`dd80547`](https://github.com/JLRoper/agent-worktree-gui/commit/dd805475f4164dff9a2999ffe39a42ae2711c5db))
- docs(reports): the clarify double draw, measured on the real records ([`3369df6`](https://github.com/JLRoper/agent-worktree-gui/commit/3369df6a13a64330f9c000b5393dc9d2f085ff76))

### Other

- chore: 2.23.10 - the version this landing carries ([`ace1ae1`](https://github.com/JLRoper/agent-worktree-gui/commit/ace1ae1af7f6c397d1c4cb8fd0984cb2e84d3a61))

## v2.23.9 — 2026-12-14 · 3 commits

[`65c8a56`](https://github.com/JLRoper/agent-worktree-gui/commit/65c8a560c4a2890b778c33eb2006aa9b7199452d) · [compare v2.23.8...v2.23.9](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.8...v2.23.9)

### Fixed

- fix(looks): the add-agent bar and the command card survive a restart ([`012debc`](https://github.com/JLRoper/agent-worktree-gui/commit/012debc22fd847a3c64165e9d3112f01b6fa91b2))

### Docs & tests

- docs: render the changelog - 1062 releases ([`020e92f`](https://github.com/JLRoper/agent-worktree-gui/commit/020e92fe6a651ec68e13150f425ed86c55d5fc45))

### Other

- chore: 2.23.9 - the version this landing carries ([`65c8a56`](https://github.com/JLRoper/agent-worktree-gui/commit/65c8a560c4a2890b778c33eb2006aa9b7199452d))

## v2.23.8 — 2026-12-14 · 4 commits

[`5394e3c`](https://github.com/JLRoper/agent-worktree-gui/commit/5394e3c7b2d80ff1c476a47feb381c2327a0abb9) · [compare v2.23.7...v2.23.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.7...v2.23.8)

### Fixed

- fix(spawn): a SPAWN line that becomes nothing wakes its author once ([`c3445ff`](https://github.com/JLRoper/agent-worktree-gui/commit/c3445ff7c0769b9b7e276b14639f3f29bb4083e6))

### Docs & tests

- docs(reports): name the store and the cache without this machine's drive letter ([`3fc5d14`](https://github.com/JLRoper/agent-worktree-gui/commit/3fc5d142e452de01a23eef8d872708d385a7a12f))
- docs: render the changelog - 1061 releases ([`3ee4648`](https://github.com/JLRoper/agent-worktree-gui/commit/3ee464899d62e32625214066acc62ef80ab6e2cd))

### Other

- chore: 2.23.8 - the version this landing carries ([`5394e3c`](https://github.com/JLRoper/agent-worktree-gui/commit/5394e3c7b2d80ff1c476a47feb381c2327a0abb9))

## v2.23.7 — 2026-12-14 · 4 commits

[`05153ce`](https://github.com/JLRoper/agent-worktree-gui/commit/05153cea9004116069ce15d1dea590c4f8f590e0) · [compare v2.23.6...v2.23.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.6...v2.23.7)

### Fixed

- fix(cost): a cache read at its own rate, and no session total at the model on screen ([`fc1696c`](https://github.com/JLRoper/agent-worktree-gui/commit/fc1696c377b0d19876cae1e20301e58920adf38b))

### Docs & tests

- docs: render the changelog - 1060 releases ([`e2ee768`](https://github.com/JLRoper/agent-worktree-gui/commit/e2ee7686c7f05896cf4b3b1fe4a32983e958d62b))
- docs(reports): the numbers the cache-read rate and the model pick moved ([`3391dd6`](https://github.com/JLRoper/agent-worktree-gui/commit/3391dd60b8eb3d5bdd8e29cd21c409509f534303))

### Other

- chore: 2.23.7 - the version this landing carries ([`05153ce`](https://github.com/JLRoper/agent-worktree-gui/commit/05153cea9004116069ce15d1dea590c4f8f590e0))

## v2.23.6 — 2026-12-14 · 5 commits

[`37f7ffd`](https://github.com/JLRoper/agent-worktree-gui/commit/37f7ffd560f4bc9c0c2074feb22788f55bb87e43) · [compare v2.23.5...v2.23.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.5...v2.23.6)

### Fixed

- fix(turns): the head draws the context a turn added, not the summed read ([`3f91552`](https://github.com/JLRoper/agent-worktree-gui/commit/3f9155270f1510dcc5ad9a773d877cc406caa577))

### Docs & tests

- test(spawn): name the measured tree without this machine's drive letter ([`106d89a`](https://github.com/JLRoper/agent-worktree-gui/commit/106d89adf78eb6930a8afa6f99c0dbe8db55188d))
- docs(reports): say which of the measured entries the store still held ([`e1fc7ff`](https://github.com/JLRoper/agent-worktree-gui/commit/e1fc7ff023a0dfcd9723a4f08d2817846655234e))
- docs: render the changelog - 1059 releases ([`dfeb7d3`](https://github.com/JLRoper/agent-worktree-gui/commit/dfeb7d323e14cb6a5587db88ae319ed63c600623))

### Other

- chore: 2.23.6 - the version this landing carries ([`37f7ffd`](https://github.com/JLRoper/agent-worktree-gui/commit/37f7ffd560f4bc9c0c2074feb22788f55bb87e43))

## v2.23.5 — 2026-12-14 · 4 commits

[`ab55862`](https://github.com/JLRoper/agent-worktree-gui/commit/ab55862744bedee7716adf09915d8a38c9f6eebc) · [compare v2.23.4...v2.23.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.4...v2.23.5)

### Fixed

- fix(spawn): applied names the job it made, and a SPAWN IN that starts nothing refuses in words ([`3aa095a`](https://github.com/JLRoper/agent-worktree-gui/commit/3aa095a110eff45a6dd4aaf84e4143d913ec45da))

### Docs & tests

- docs(reports): name the merge the numbers were re-measured on ([`631d59e`](https://github.com/JLRoper/agent-worktree-gui/commit/631d59ed4d8dc4549da005385571078b41299146))
- docs: render the changelog - 1058 releases ([`d48581f`](https://github.com/JLRoper/agent-worktree-gui/commit/d48581f3b8f868127ee88631e6397e0a9c5cb9c2))

### Other

- chore: 2.23.5 - the version this landing carries ([`ab55862`](https://github.com/JLRoper/agent-worktree-gui/commit/ab55862744bedee7716adf09915d8a38c9f6eebc))

## v2.23.4 — 2026-12-14 · 5 commits

[`b8cbf8c`](https://github.com/JLRoper/agent-worktree-gui/commit/b8cbf8c0d017d11c3ffe044e63fdcd25171431e6) · [compare v2.23.3...v2.23.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.3...v2.23.4)

### Fixed

- fix(turns): the header shows input and output under arrows, not a tok total ([`1318396`](https://github.com/JLRoper/agent-worktree-gui/commit/1318396c408874845f8a52506ef3fdd5a7c798fe))

### Docs & tests

- docs: render the changelog - 1057 releases ([`819bcd5`](https://github.com/JLRoper/agent-worktree-gui/commit/819bcd5145425cd86e8adae503089c8783146f0e))
- docs(reports): the turn header's chip, measured before and after on the row's own run ([`3df0a8c`](https://github.com/JLRoper/agent-worktree-gui/commit/3df0a8c7249fd89c56f9d5e734a7ddc9d214b1b0))

### Other

- chore: allow the measured job store path in the clarify report ([`d1f7ed2`](https://github.com/JLRoper/agent-worktree-gui/commit/d1f7ed281512143db671f517834de955dc97a488))
- chore: 2.23.4 - the version this landing carries ([`b8cbf8c`](https://github.com/JLRoper/agent-worktree-gui/commit/b8cbf8c0d017d11c3ffe044e63fdcd25171431e6))

## v2.23.3 — 2026-12-14 · 3 commits

[`f9ea487`](https://github.com/JLRoper/agent-worktree-gui/commit/f9ea487f64ea421e32469a49201721695f634002) · [compare v2.23.2...v2.23.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.2...v2.23.3)

### Fixed

- fix(clarify): hold every question of one call so the card can draw it ([`cfc52f9`](https://github.com/JLRoper/agent-worktree-gui/commit/cfc52f9feb7ac048919239e410f08b973d196a45))

### Docs & tests

- docs: render the changelog - 1056 releases ([`2ce02f1`](https://github.com/JLRoper/agent-worktree-gui/commit/2ce02f1e1df82aec8f67f7c39dd21b14ea64b0a0))

### Other

- chore: 2.23.1 - the version this landing carries ([`f9ea487`](https://github.com/JLRoper/agent-worktree-gui/commit/f9ea487f64ea421e32469a49201721695f634002))

## v2.23.2 — 2026-12-14 · 3 commits

[`ada261e`](https://github.com/JLRoper/agent-worktree-gui/commit/ada261e37ca2b8e2e54ef3ed8820df28b8ea33aa) · [compare v2.23.0...v2.23.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.23.0...v2.23.2)

### Docs & tests

- docs: render the changelog - 1055 releases ([`827e476`](https://github.com/JLRoper/agent-worktree-gui/commit/827e476b4eac02f0a839e92645582863da1d1adf))
- docs: one page for how the board is driven, and a short AGENTS.md ([`26d8614`](https://github.com/JLRoper/agent-worktree-gui/commit/26d8614c4089d8db9bd37c838bea7403c790ad4e))

### Other

- chore: 2.23.2 - the version this landing carries ([`ada261e`](https://github.com/JLRoper/agent-worktree-gui/commit/ada261e37ca2b8e2e54ef3ed8820df28b8ea33aa))

## v2.23.0 — 2026-12-14 · 3 commits

[`4bc7272`](https://github.com/JLRoper/agent-worktree-gui/commit/4bc72723b9ffd34a87ee7ac58e59d15a4c347a0c) · [compare v2.22.15...v2.23.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.15...v2.23.0)

### Docs & tests

- docs: render the changelog - 1054 releases ([`29ea8a7`](https://github.com/JLRoper/agent-worktree-gui/commit/29ea8a77939bace0373f5c2ab2cb7efce17906d0))

### Other

- Steer a run whose PR landed itself, and a stalled one once ([`de053b9`](https://github.com/JLRoper/agent-worktree-gui/commit/de053b950c680cbb1be60e07bbab4e090753705d))
- chore: 2.23.0 - the version this landing carries ([`4bc7272`](https://github.com/JLRoper/agent-worktree-gui/commit/4bc72723b9ffd34a87ee7ac58e59d15a4c347a0c))

## v2.22.15 — 2026-12-14 · 3 commits

[`363c0c9`](https://github.com/JLRoper/agent-worktree-gui/commit/363c0c9aa16117a4d252595c8cc1bb32de0b4955) · [compare v2.22.14...v2.22.15](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.14...v2.22.15)

### Fixed

- fix(cleanup): sweep the worktree directories git no longer knows ([`de450e4`](https://github.com/JLRoper/agent-worktree-gui/commit/de450e4ecb2ae37910b42a44bf9861eed7581381))

### Docs & tests

- docs: render the changelog - 1053 releases ([`7959ef3`](https://github.com/JLRoper/agent-worktree-gui/commit/7959ef3c8308a3f300b936111a4b08e15788820c))

### Other

- chore: 2.22.15 - the version this landing carries ([`363c0c9`](https://github.com/JLRoper/agent-worktree-gui/commit/363c0c9aa16117a4d252595c8cc1bb32de0b4955))

## v2.22.14 — 2026-12-14 · 6 commits

[`97d7548`](https://github.com/JLRoper/agent-worktree-gui/commit/97d754848ed5410e5048577a4a762d96c6b3dce7) · [compare v2.22.13...v2.22.14](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.13...v2.22.14)

### Docs & tests

- test(cut): the quoted refusal names a relative tree, not an absolute path ([`1b8f43f`](https://github.com/JLRoper/agent-worktree-gui/commit/1b8f43f63847634f5421dba0dd13e4b2f726247f))
- docs: the report names the measured commit and what landed after it ([`9c9ff03`](https://github.com/JLRoper/agent-worktree-gui/commit/9c9ff038556bfc5a67eee9a3b112cdf7e80f7039))
- docs: the report names the rebased commit it measured ([`589e6c0`](https://github.com/JLRoper/agent-worktree-gui/commit/589e6c0ef5e69535fc9f6b81b21fd148348e38f1))
- docs: render the changelog - 1052 releases ([`61c1412`](https://github.com/JLRoper/agent-worktree-gui/commit/61c1412cc12ae09ef89523e042aff8b14f45d4e4))

### Other

- A thought ends the gateway wait row, not just a stream event ([`b146f37`](https://github.com/JLRoper/agent-worktree-gui/commit/b146f3702626be4fb514254058571c9ddec64e14))
- chore: 2.22.14 - the version this landing carries ([`97d7548`](https://github.com/JLRoper/agent-worktree-gui/commit/97d754848ed5410e5048577a4a762d96c6b3dce7))

## v2.22.13 — 2026-12-14 · 5 commits

[`8757c9e`](https://github.com/JLRoper/agent-worktree-gui/commit/8757c9ea7d41eebae80f6909c1448bb0ce61f52f) · [compare v2.22.12...v2.22.13](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.12...v2.22.13)

### Fixed

- fix(cut): a brief that forbids a file does not reserve it ([`c601fa6`](https://github.com/JLRoper/agent-worktree-gui/commit/c601fa62410c548551ab253d8811cb83f96d91f7))

### Docs & tests

- docs(reports): the answer that existed and was never drawn, measured on main and on the branch ([`e10d9ea`](https://github.com/JLRoper/agent-worktree-gui/commit/e10d9eaae7a89701168d9b4c943a410d1f5c697d))
- docs: render the changelog - 1051 releases ([`e6cb7fe`](https://github.com/JLRoper/agent-worktree-gui/commit/e6cb7fe0035370b3848d44bf74bb2168b7f7a784))
- docs: where the cut builds its touched-file set, frozen at 2ba4460b ([`ac9ffa5`](https://github.com/JLRoper/agent-worktree-gui/commit/ac9ffa5e1b063cf18a6d3748ab28b2e8145b2676))

### Other

- chore: 2.22.13 - the version this landing carries ([`8757c9e`](https://github.com/JLRoper/agent-worktree-gui/commit/8757c9ea7d41eebae80f6909c1448bb0ce61f52f))

## v2.22.12 — 2026-12-14 · 3 commits

[`e5228cc`](https://github.com/JLRoper/agent-worktree-gui/commit/e5228cce9a945ebf2989c223d8862e403473e3af) · [compare v2.22.11...v2.22.12](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.11...v2.22.12)

### Fixed

- fix(jobs): record the answer a run hands over only at its end ([`a11cea1`](https://github.com/JLRoper/agent-worktree-gui/commit/a11cea19adad6d2df5e8e853edd35fa66ab6b983))

### Docs & tests

- docs: render the changelog - 1050 releases ([`e4c6aa8`](https://github.com/JLRoper/agent-worktree-gui/commit/e4c6aa8268d3cbd15c0010cb4ebb93048d450b74))

### Other

- chore: 2.22.12 - the version this landing carries ([`e5228cc`](https://github.com/JLRoper/agent-worktree-gui/commit/e5228cce9a945ebf2989c223d8862e403473e3af))

## v2.22.11 — 2026-12-14 · 3 commits

[`b32aad3`](https://github.com/JLRoper/agent-worktree-gui/commit/b32aad3099b8ec6368d01346d5282d53df6e2499) · [compare v2.22.10...v2.22.11](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.10...v2.22.11)

### Fixed

- fix(assistant): a new model gets the charter in full ([`3692dbc`](https://github.com/JLRoper/agent-worktree-gui/commit/3692dbcd76ba0d3de92ac9534caa4d6c25ce07d8))

### Docs & tests

- docs: render the changelog - 1049 releases ([`756e179`](https://github.com/JLRoper/agent-worktree-gui/commit/756e179d2e70e673578c0fec0a8426534bd474d1))

### Other

- chore: 2.22.11 - the version this landing carries ([`b32aad3`](https://github.com/JLRoper/agent-worktree-gui/commit/b32aad3099b8ec6368d01346d5282d53df6e2499))

## v2.22.10 — 2026-12-14 · 2 commits

[`effad21`](https://github.com/JLRoper/agent-worktree-gui/commit/effad2132a85c1450143782fd01873982f477bb8) · [compare v2.22.9...v2.22.10](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.9...v2.22.10)

### Fixed

- fix(assistant): one settle writes one alert card, never two ([`effad21`](https://github.com/JLRoper/agent-worktree-gui/commit/effad2132a85c1450143782fd01873982f477bb8))

### Docs & tests

- docs: render the changelog - 1048 releases ([`cbc0d0b`](https://github.com/JLRoper/agent-worktree-gui/commit/cbc0d0b6cd73e140f45b8359c430ffdf4537d8ee))

## v2.22.9 — 2026-12-14 · 3 commits

[`916d14c`](https://github.com/JLRoper/agent-worktree-gui/commit/916d14ce54f69c2e1a57c54e63d508f0b35228b5) · [compare v2.22.8...v2.22.9](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.8...v2.22.9)

### Fixed

- fix(assistant): age out the digest's refusal lines so the newest one is not buried ([`060790e`](https://github.com/JLRoper/agent-worktree-gui/commit/060790e52978a9f102c42d0d2d9c161cb1bb4d94))

### Docs & tests

- docs: render the changelog - 1047 releases ([`3a9f8e8`](https://github.com/JLRoper/agent-worktree-gui/commit/3a9f8e85dbd4b3700ef68b368d2254e85cc2fc7f))

### Other

- chore: 2.22.9 - the version this landing carries ([`916d14c`](https://github.com/JLRoper/agent-worktree-gui/commit/916d14ce54f69c2e1a57c54e63d508f0b35228b5))

## v2.22.8 — 2026-12-14 · 3 commits

[`d861b59`](https://github.com/JLRoper/agent-worktree-gui/commit/d861b59039d294920ef1fe52f2dbe2a01c3e8ff8) · [compare v2.22.7...v2.22.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.7...v2.22.8)

### Fixed

- fix(cleanup): retry a Permission-denied removal, and sweep what still stands ([`c4a12cd`](https://github.com/JLRoper/agent-worktree-gui/commit/c4a12cd0cf68a04f4fd0f7e64eab8bd1b7400526))

### Docs & tests

- docs: render the changelog - 1046 releases ([`ae6dbd7`](https://github.com/JLRoper/agent-worktree-gui/commit/ae6dbd78ab81f0fc5f560bc406300ea150dd9ce4))

### Other

- chore: 2.22.8 - the version this landing carries ([`d861b59`](https://github.com/JLRoper/agent-worktree-gui/commit/d861b59039d294920ef1fe52f2dbe2a01c3e8ff8))

## v2.22.7 — 2026-12-14 · 4 commits

[`1e3311f`](https://github.com/JLRoper/agent-worktree-gui/commit/1e3311faf04ae5d2be8420d6286c323b31bcca1d) · [compare v2.22.6...v2.22.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.6...v2.22.7)

### Fixed

- fix(assistant): the prompt budget counts the ask box, and each diagram its own shares ([`85fad51`](https://github.com/JLRoper/agent-worktree-gui/commit/85fad5103a62d13477e7a065f34a7c778c3b0396))

### Docs & tests

- test(assistant): name the fixture tree relatively, so the absolute-path gate stays clean ([`83e71ac`](https://github.com/JLRoper/agent-worktree-gui/commit/83e71acca0f293d634dedab387a3277c9293eb8a))
- docs: render the changelog - 1045 releases ([`678d3c3`](https://github.com/JLRoper/agent-worktree-gui/commit/678d3c340548f62c57a94f9526bc4232f831f907))

### Other

- chore: 2.22.7 - the version this landing carries ([`1e3311f`](https://github.com/JLRoper/agent-worktree-gui/commit/1e3311faf04ae5d2be8420d6286c323b31bcca1d))

## v2.22.6 — 2026-12-14 · 3 commits

[`ad824b3`](https://github.com/JLRoper/agent-worktree-gui/commit/ad824b30054251f5570385d24618e7c7a2e0f4a8) · [compare v2.22.5...v2.22.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.5...v2.22.6)

### Fixed

- fix(assistant): a reconcile failure reads unverified, and a refusal wakes its author once ([`d2cd959`](https://github.com/JLRoper/agent-worktree-gui/commit/d2cd959065c8ca6c5c2ed761bc55f2e42092c3fd))

### Docs & tests

- docs: render the changelog - 1044 releases ([`1f04bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/1f04bb16b951e9e7aa41cc63e579c75db61e7430))

### Other

- chore: 2.22.6 - the version this landing carries ([`ad824b3`](https://github.com/JLRoper/agent-worktree-gui/commit/ad824b30054251f5570385d24618e7c7a2e0f4a8))

## v2.22.5 — 2026-12-14 · 4 commits

[`bce4810`](https://github.com/JLRoper/agent-worktree-gui/commit/bce4810b61dbb625c9faed6f49a0776ab86a19e0) · [compare v2.22.4...v2.22.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.4...v2.22.5)

### Fixed

- fix(jobs): a card whose gateway died closes itself instead of hanging ([`00d1954`](https://github.com/JLRoper/agent-worktree-gui/commit/00d19543e64785d36488cff5cdd45d9050ec6f67))

### Docs & tests

- docs: render the changelog - 1043 releases ([`6e77ede`](https://github.com/JLRoper/agent-worktree-gui/commit/6e77ede710ed6a9b7831c56cbd6b3284f6982a6f))
- test(jobs): the three fake-gateway cases, the budget test, and the verifier ([`5a91b08`](https://github.com/JLRoper/agent-worktree-gui/commit/5a91b08821ed2a1958042f95e1d72fae4d1d3ef3))

### Other

- chore: 2.22.5 - the version this landing carries ([`bce4810`](https://github.com/JLRoper/agent-worktree-gui/commit/bce4810b61dbb625c9faed6f49a0776ab86a19e0))

## v2.22.4 — 2026-12-11 · 6 commits

[`f59fdc9`](https://github.com/JLRoper/agent-worktree-gui/commit/f59fdc90c62e1e83905ccbe7b97572eda812c6f7) · [compare v2.22.2...v2.22.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.2...v2.22.4)

### Fixed

- fix(looks): keep the reader's project colours and console font across origins ([`82245a3`](https://github.com/JLRoper/agent-worktree-gui/commit/82245a3c71e0c6f54669819bedfd131bbcc0ef16))

### Docs & tests

- docs: render the changelog - 1042 releases ([`91771ba`](https://github.com/JLRoper/agent-worktree-gui/commit/91771ba34ddb8304878735ebc2312b58bd88bdd0))
- test(settings): every settings surface is proved across a real node restart ([`bc9d058`](https://github.com/JLRoper/agent-worktree-gui/commit/bc9d058df5d1a9338afaf1b1d45904eed8fbc29d))
- test(settings): the restart proof now covers the panel's looks, and waits for the debounced store ([`c777a77`](https://github.com/JLRoper/agent-worktree-gui/commit/c777a770b66bd2bd022711b868b2d7c4f933e1ef))
- docs(reports): the settings restart sweep, and why the reader's colours were never on the server ([`8b69fb1`](https://github.com/JLRoper/agent-worktree-gui/commit/8b69fb1ec1b5ea36113602751a6ac7a16cdeac0f))

### Other

- chore: 2.22.4 - the version this landing carries ([`f59fdc9`](https://github.com/JLRoper/agent-worktree-gui/commit/f59fdc90c62e1e83905ccbe7b97572eda812c6f7))

## v2.22.2 — 2026-12-11 · 3 commits

[`ecd54b4`](https://github.com/JLRoper/agent-worktree-gui/commit/ecd54b438696be0890e91be961a3218e548506a9) · [compare v2.22.1...v2.22.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.1...v2.22.2)

### Fixed

- fix(assistant): a settled job releases only its own claim, not every turn on the thread ([`0a26a2e`](https://github.com/JLRoper/agent-worktree-gui/commit/0a26a2e07ea925ef7b03b36c632eee4169f1e8fc))

### Docs & tests

- docs: render the changelog - 1041 releases ([`b3459b7`](https://github.com/JLRoper/agent-worktree-gui/commit/b3459b7e486ce197e4d2ec02adf5b0bc49ab55fc))

### Other

- chore: 2.22.2 - the version this landing carries ([`ecd54b4`](https://github.com/JLRoper/agent-worktree-gui/commit/ecd54b438696be0890e91be961a3218e548506a9))

## v2.22.1 — 2026-12-10 · 3 commits

[`43082e1`](https://github.com/JLRoper/agent-worktree-gui/commit/43082e184e25a9d19cc729d2766dcb2de9e4cf13) · [compare v2.22.0...v2.22.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.22.0...v2.22.1)

### Fixed

- fix(console): a sent reply stays in the box when a second box for the thread holds a draft ([`8874c39`](https://github.com/JLRoper/agent-worktree-gui/commit/8874c39ee1c713f44f3c24d2c2b4f3a2711caa8d))

### Docs & tests

- docs: render the changelog - 1040 releases ([`3eea490`](https://github.com/JLRoper/agent-worktree-gui/commit/3eea490ee4ade6ce133eeea43a6a559516ce275e))

### Other

- chore: 2.22.1 - the version this landing carries ([`43082e1`](https://github.com/JLRoper/agent-worktree-gui/commit/43082e184e25a9d19cc729d2766dcb2de9e4cf13))

## v2.22.0 — 2026-12-10 · 6 commits

[`4bb15f9`](https://github.com/JLRoper/agent-worktree-gui/commit/4bb15f979f8b575c4432f7b5548ba501532533d2) · [compare v2.21.9...v2.22.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.9...v2.22.0)

### Added

- feat(restart): refuse a gateway bounce during a fresh Defender block, and a second bounce inside ten minutes ([`45377de`](https://github.com/JLRoper/agent-worktree-gui/commit/45377de51a165a488549b4c475e9b68ead93b90d))

### Fixed

- fix(tests): the guard fixtures name the launcher by %LOCALAPPDATA%, not a machine path ([`cb8bb36`](https://github.com/JLRoper/agent-worktree-gui/commit/cb8bb36118348611940da9e9ba934b67093e3c66))

### Docs & tests

- docs: render the changelog - 1039 releases ([`abe28c7`](https://github.com/JLRoper/agent-worktree-gui/commit/abe28c75495824e6c24991b03e159128e8c6d2ad))
- docs(reports): the Defender and loop guards, their refusals and the proof ([`919e97d`](https://github.com/JLRoper/agent-worktree-gui/commit/919e97db2162252d0bf4f15cb23bc23e6dbe5d11))

### Other

- chore: render the pipeline map at 2.21.9 ([`77ddef2`](https://github.com/JLRoper/agent-worktree-gui/commit/77ddef23c3fdc6aa0b8575f9e28db96050c206b2))
- chore: 2.22.0 - the version this landing carries ([`4bb15f9`](https://github.com/JLRoper/agent-worktree-gui/commit/4bb15f979f8b575c4432f7b5548ba501532533d2))

## v2.21.9 — 2026-12-10 · 4 commits

[`37ccb84`](https://github.com/JLRoper/agent-worktree-gui/commit/37ccb84ac43e0a29fefd612aefaf0764e375eb7e) · [compare v2.21.8...v2.21.9](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.8...v2.21.9)

### Fixed

- fix(console): Ctrl+Enter keeps a caret line below the newline ([`0242e32`](https://github.com/JLRoper/agent-worktree-gui/commit/0242e322ff8f740c64670c4ed7f015d75b192341))

### Docs & tests

- docs: render the changelog - 1038 releases ([`ae7e9c0`](https://github.com/JLRoper/agent-worktree-gui/commit/ae7e9c093aa8fa1151975ee4e394986facde8629))

### Other

- chore: render the pipeline map at 2.21.8 ([`7a91501`](https://github.com/JLRoper/agent-worktree-gui/commit/7a915019f7dd7c07e6fb0ea37285d9b413b541f7))
- chore: 2.21.9 - the version this landing carries ([`37ccb84`](https://github.com/JLRoper/agent-worktree-gui/commit/37ccb84ac43e0a29fefd612aefaf0764e375eb7e))

## v2.21.8 — 2026-12-10 · 3 commits

[`78a4146`](https://github.com/JLRoper/agent-worktree-gui/commit/78a4146db23bc16e169243a41a94ca341412d0f2) · [compare v2.21.7...v2.21.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.7...v2.21.8)

### Fixed

- fix(tests): the five files main was red in, 11 failures to 0 ([`313f8e7`](https://github.com/JLRoper/agent-worktree-gui/commit/313f8e7879e0141d772fa89febeea16e168ea920))

### Docs & tests

- docs: render the changelog - 1037 releases ([`eaed295`](https://github.com/JLRoper/agent-worktree-gui/commit/eaed2953ba8406b3ab1fcba15b90d5fb4efacf6f))

### Other

- chore: 2.21.8 - the version this landing carries ([`78a4146`](https://github.com/JLRoper/agent-worktree-gui/commit/78a4146db23bc16e169243a41a94ca341412d0f2))

## v2.21.7 — 2026-12-10 · 3 commits

[`9ec7da5`](https://github.com/JLRoper/agent-worktree-gui/commit/9ec7da5bc1253ab787233c40514f041b75accf99) · [compare v2.21.6...v2.21.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.6...v2.21.7)

### Fixed

- fix(permissions): the badge's check pins two feeds, not a superseded one ([`32c9b63`](https://github.com/JLRoper/agent-worktree-gui/commit/32c9b63e7579d58b3f2f9d098ab51ce55e6c906e))

### Docs & tests

- docs: render the changelog - 1036 releases ([`0da695f`](https://github.com/JLRoper/agent-worktree-gui/commit/0da695fc2b7407a35417e99681218259babe7bbb))

### Other

- chore: 2.21.7 - the version this landing carries ([`9ec7da5`](https://github.com/JLRoper/agent-worktree-gui/commit/9ec7da5bc1253ab787233c40514f041b75accf99))

## v2.21.6 — 2026-12-10 · 3 commits

[`d075122`](https://github.com/JLRoper/agent-worktree-gui/commit/d07512230c8a5cda884cbddf8035f8d14292b23a) · [compare v2.21.5...v2.21.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.5...v2.21.6)

### Fixed

- fix(panel): a granted cut-from-remote is not asked again on replay ([`4ea0499`](https://github.com/JLRoper/agent-worktree-gui/commit/4ea049937ff3bc914f7ccf77b9cae14a0f8136a9))

### Docs & tests

- docs: render the changelog - 1035 releases ([`018cc9d`](https://github.com/JLRoper/agent-worktree-gui/commit/018cc9dcb81dad7d2825cb3897260d2a40dd7c3f))

### Other

- chore: 2.21.6 - the version this landing carries ([`d075122`](https://github.com/JLRoper/agent-worktree-gui/commit/d07512230c8a5cda884cbddf8035f8d14292b23a))

## v2.21.5 — 2026-12-10 · 4 commits

[`8e7d336`](https://github.com/JLRoper/agent-worktree-gui/commit/8e7d336c2a206af1b402064524e33d57df798243) · [compare v2.21.4...v2.21.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.4...v2.21.5)

### Fixed

- fix(console): Ctrl+Enter lands from the document, above the Queue guard ([`72a7ea3`](https://github.com/JLRoper/agent-worktree-gui/commit/72a7ea39a4331fa772158a64ff7494ba041e22cc))

### Docs & tests

- docs(reports): the added stamp's report, frozen at 2.21.4 ([`40dab6c`](https://github.com/JLRoper/agent-worktree-gui/commit/40dab6cb345e5a0d3939259d5a89a8a142ee9762))
- docs: render the changelog - 1034 releases ([`3a71cdc`](https://github.com/JLRoper/agent-worktree-gui/commit/3a71cdc478b3d12c5da5449c9f15936fa1d3e8f3))

### Other

- chore: 2.21.5 - the version this landing carries ([`8e7d336`](https://github.com/JLRoper/agent-worktree-gui/commit/8e7d336c2a206af1b402064524e33d57df798243))

## v2.21.4 — 2026-12-10 · 5 commits

[`85400fd`](https://github.com/JLRoper/agent-worktree-gui/commit/85400fdc2bb70bee124c61ff4890cacdfe5d9faa) · [compare v2.21.3...v2.21.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.3...v2.21.4)

### Added

- feat(initiatives): stamp every link with the instant it was added ([`ec117e0`](https://github.com/JLRoper/agent-worktree-gui/commit/ec117e0fcfd8798793dad517a1b86e34815d8e57))
- feat(initiatives): draw the link's added date between the kind chip and the title ([`4d91dd2`](https://github.com/JLRoper/agent-worktree-gui/commit/4d91dd223ada73ad714853965c1cbc29624b2bff))

### Docs & tests

- docs: render the changelog - 1033 releases ([`39141e5`](https://github.com/JLRoper/agent-worktree-gui/commit/39141e53b1349ee5dde8d524f92a0db6b9b129fa))
- test(initiatives): the links gate proves the added stamp on every kind ([`4945350`](https://github.com/JLRoper/agent-worktree-gui/commit/494535085397178b9214f1c2508dead9aabd954c))

### Other

- chore: 2.21.4 - the version this landing carries ([`85400fd`](https://github.com/JLRoper/agent-worktree-gui/commit/85400fdc2bb70bee124c61ff4890cacdfe5d9faa))

## v2.21.3 — 2026-12-09 · 5 commits

[`116e524`](https://github.com/JLRoper/agent-worktree-gui/commit/116e524154c37566908f54979538eab9fcd06e72) · [compare v2.21.2...v2.21.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.2...v2.21.3)

### Docs & tests

- docs(reports): the per-profile surfaces at 2.21.2 ([`5f2b06f`](https://github.com/JLRoper/agent-worktree-gui/commit/5f2b06f77f514b7288ed19d0682f6abf553b3a4b))
- docs: render the changelog - 1032 releases ([`107f872`](https://github.com/JLRoper/agent-worktree-gui/commit/107f87266f57cd0f0af663f682a3373a948e100f))
- docs(reports): the shape scan's 47 new digit runs, grouped by its scrubber ([`5fe89d0`](https://github.com/JLRoper/agent-worktree-gui/commit/5fe89d04db76d4abb88b3d6cbb85bccaee2871bf))

### Other

- chore(version-tags): the four anchor defects and the stale pin ([`d6ca20c`](https://github.com/JLRoper/agent-worktree-gui/commit/d6ca20cbb1c1a22e04fb18e21082e473d012df38))
- chore: 2.21.3 - the version this landing carries ([`116e524`](https://github.com/JLRoper/agent-worktree-gui/commit/116e524154c37566908f54979538eab9fcd06e72))

## v2.21.2 — 2026-12-09 · 2 commits

[`13f4956`](https://github.com/JLRoper/agent-worktree-gui/commit/13f4956cc57c7d73c989a4c1b571fde6f23f1fba) · [compare v2.21.1...v2.21.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.1...v2.21.2)

### Docs & tests

- docs: render the changelog - 1031 releases ([`a792a43`](https://github.com/JLRoper/agent-worktree-gui/commit/a792a433c6f4aa92ff349ca9cf25b53f5e6735e4))

### Other

- chore: 2.21.2 - the version this landing carries ([`13f4956`](https://github.com/JLRoper/agent-worktree-gui/commit/13f4956cc57c7d73c989a4c1b571fde6f23f1fba))

## v2.21.1 — 2026-12-09 · 3 commits

[`5a78e5c`](https://github.com/JLRoper/agent-worktree-gui/commit/5a78e5c9eedbf48b42f39a49e8f882e584316a6d) · [compare v2.21.0...v2.21.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.21.0...v2.21.1)

### Docs & tests

- docs(reports): the profile key at 2.21.0, before and after the .env line ([`049cb57`](https://github.com/JLRoper/agent-worktree-gui/commit/049cb57e0bee36b7c7243df4f5fe57fe973cb4f9))
- docs: render the changelog - 1030 releases ([`4958a03`](https://github.com/JLRoper/agent-worktree-gui/commit/4958a03d16e845408ca7508b5677c291649c803a))
- docs(reports): the profile exit gate at 2.21.1 (#1208) ([`5a78e5c`](https://github.com/JLRoper/agent-worktree-gui/commit/5a78e5c9eedbf48b42f39a49e8f882e584316a6d))

## v2.21.0 — 2026-12-09 · 4 commits

[`b4a8f58`](https://github.com/JLRoper/agent-worktree-gui/commit/b4a8f5850998780680188adad8d8ced5e9c418c3) · [compare v2.20.6...v2.21.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.6...v2.21.0)

### Added

- feat(profile-key): a served profile's own key, proved at its door ([`11c4ade`](https://github.com/JLRoper/agent-worktree-gui/commit/11c4ade9b7cb9f2057cbba0c431ddb99cd289a98))

### Docs & tests

- docs(reports): the boot session reconcile at 2.20.6 ([`030f761`](https://github.com/JLRoper/agent-worktree-gui/commit/030f761634882033d76543b2aed9c2927a6a1f00))
- docs: render the changelog - 1029 releases ([`af02635`](https://github.com/JLRoper/agent-worktree-gui/commit/af026350028c014e8aeb5b62537cf287ca6aba9a))

### Other

- chore: 2.21.0 - the version this landing carries ([`b4a8f58`](https://github.com/JLRoper/agent-worktree-gui/commit/b4a8f5850998780680188adad8d8ced5e9c418c3))

## v2.20.6 — 2026-12-09 · 3 commits

[`4595a17`](https://github.com/JLRoper/agent-worktree-gui/commit/4595a177d79b9883499db50ac4e01710c3e1b877) · [compare v2.20.5...v2.20.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.5...v2.20.6)

### Fixed

- fix(sessions): close the gateway sessions no live job holds, at boot ([`cfab050`](https://github.com/JLRoper/agent-worktree-gui/commit/cfab0503902858d43352adce1b02da6c1fd0d95c))

### Docs & tests

- docs: render the changelog - 1028 releases ([`06e1871`](https://github.com/JLRoper/agent-worktree-gui/commit/06e18715a19dc48abcddbe550380eb4df2b88193))

### Other

- chore: 2.20.6 - the version this landing carries ([`4595a17`](https://github.com/JLRoper/agent-worktree-gui/commit/4595a177d79b9883499db50ac4e01710c3e1b877))

## v2.20.5 — 2026-12-09 · 4 commits

[`07d5a9d`](https://github.com/JLRoper/agent-worktree-gui/commit/07d5a9d9a1f7b124c8403f0c1cb453970460af03) · [compare v2.20.4...v2.20.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.4...v2.20.5)

### Docs & tests

- test(clarify): keep machine paths out of the fixture records ([`3354e6c`](https://github.com/JLRoper/agent-worktree-gui/commit/3354e6cd70d486509fe178b7a43f8ed7c529c216))
- docs: render the changelog - 1027 releases ([`70de129`](https://github.com/JLRoper/agent-worktree-gui/commit/70de12988b6bb5dfc78a14db1423c2aa8191a573))
- docs(reports): the clarify card report at its landed version, 2.20.4 ([`1757984`](https://github.com/JLRoper/agent-worktree-gui/commit/175798412c4845c0e69b64270167b996d4a486f3))

### Other

- chore: 2.20.5 - the version this landing carries ([`07d5a9d`](https://github.com/JLRoper/agent-worktree-gui/commit/07d5a9d9a1f7b124c8403f0c1cb453970460af03))

## v2.20.4 — 2026-12-09 · 4 commits

[`b77cba7`](https://github.com/JLRoper/agent-worktree-gui/commit/b77cba7e7bed8874eea0bae5e77aa38ad531e17a) · [compare v2.20.3...v2.20.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.3...v2.20.4)

### Added

- feat(clarify): fold a wall, lift a numbered list, label the free-text box, and bounce a bad shape once ([`3122391`](https://github.com/JLRoper/agent-worktree-gui/commit/31223912741ccc603b9917a12dc8e14dc5831e1b))

### Docs & tests

- docs: render the changelog - 1026 releases ([`b1dfd87`](https://github.com/JLRoper/agent-worktree-gui/commit/b1dfd87772205ce34f6c1ed076a43d973a7d88c4))
- docs(reports): the clarify card at 2.20.3 - the fold, the lift, the free-text box and the shape bounce ([`90369f0`](https://github.com/JLRoper/agent-worktree-gui/commit/90369f033ab95324220d2c5df35c0d64bbdd1a98))

### Other

- chore: 2.20.4 - the version this landing carries ([`b77cba7`](https://github.com/JLRoper/agent-worktree-gui/commit/b77cba7e7bed8874eea0bae5e77aa38ad531e17a))

## v2.20.3 — 2026-12-09 · 2 commits

[`54ebcb1`](https://github.com/JLRoper/agent-worktree-gui/commit/54ebcb11b5b2811fd8ecb1bf08c7be6e8fbf1375) · [compare v2.20.2...v2.20.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.2...v2.20.3)

### Fixed

- fix(clarify): a queued re-ask's turn is a re-ask, not an answer ([`1458fca`](https://github.com/JLRoper/agent-worktree-gui/commit/1458fca19c6ce2ff206f9260ddbcbcd6a56ad4d1))

### Other

- chore: 2.20.3 - the version this landing carries ([`54ebcb1`](https://github.com/JLRoper/agent-worktree-gui/commit/54ebcb11b5b2811fd8ecb1bf08c7be6e8fbf1375))

## v2.20.2 — 2026-12-09 · 3 commits

[`b332377`](https://github.com/JLRoper/agent-worktree-gui/commit/b3323779650360dc29db5b7a6b99f156c5436dd3) · [compare v2.20.1...v2.20.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.1...v2.20.2)

### Docs & tests

- docs: render the changelog - 1024 releases ([`fa1205b`](https://github.com/JLRoper/agent-worktree-gui/commit/fa1205b0303f102736d8c8dec0e8c370355a96ff))
- docs(reports): the seven SPAWN canaries and the six refusals at 2.20.0 (#1075) ([`330f979`](https://github.com/JLRoper/agent-worktree-gui/commit/330f97999d4f2eabc026d14806cca8955d6539d0))

### Other

- chore: 2.20.2 - the version this landing carries ([`b332377`](https://github.com/JLRoper/agent-worktree-gui/commit/b3323779650360dc29db5b7a6b99f156c5436dd3))

## v2.20.1 — 2026-12-09 · 5 commits

[`a11c4ad`](https://github.com/JLRoper/agent-worktree-gui/commit/a11c4add15a8b820e8a4e12280fd8a0cff016a0d) · [compare v2.20.0...v2.20.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.20.0...v2.20.1)

### Added

- feat(clarify): queue a re-ask behind a live run instead of refusing it ([`18d6ea8`](https://github.com/JLRoper/agent-worktree-gui/commit/18d6ea8d3d6ca57476f959a05c974d036dc937f3))

### Docs & tests

- docs(reports): the SPAWN form suite at 2.20.0 - 11 forms start and link their row, 5 illegal ones refuse by name (#1053) ([`f6bb90f`](https://github.com/JLRoper/agent-worktree-gui/commit/f6bb90f22925b2b330bedb6166e88a8f7c5d13cd))
- docs: render the changelog - 1023 releases ([`dac8376`](https://github.com/JLRoper/agent-worktree-gui/commit/dac8376bfe502fb64fa88bd30a5e6e5405623083))
- docs: the re-ask popup capture at the build this gate proved ([`3816d4f`](https://github.com/JLRoper/agent-worktree-gui/commit/3816d4f2c4464dcd933728fa0514723d6eb37f93))

### Other

- chore: 2.20.1 - the version this landing carries ([`a11c4ad`](https://github.com/JLRoper/agent-worktree-gui/commit/a11c4add15a8b820e8a4e12280fd8a0cff016a0d))

## v2.20.0 — 2026-12-08 · 3 commits

[`363b39a`](https://github.com/JLRoper/agent-worktree-gui/commit/363b39a132738693fe936f74f4488f20ad6862a7) · [compare v2.19.4...v2.20.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.19.4...v2.20.0)

### Docs & tests

- docs: render the changelog - 1022 releases ([`75c610f`](https://github.com/JLRoper/agent-worktree-gui/commit/75c610fd6b49ea55cb29fc1f16475a679ca273ff))
- test(spawn): the form suite the initiative is judged by (#1053) ([`3cd3ecb`](https://github.com/JLRoper/agent-worktree-gui/commit/3cd3ecbc59b3195afebf2e61f0ab04bcf10328b0))

### Other

- chore: 2.20.0 - the version this landing carries ([`363b39a`](https://github.com/JLRoper/agent-worktree-gui/commit/363b39a132738693fe936f74f4488f20ad6862a7))

## v2.19.4 — 2026-12-08 · 2 commits

[`cb5d981`](https://github.com/JLRoper/agent-worktree-gui/commit/cb5d981b480c6d1d8e48ce79950c1758279d70e9) · [compare v2.19.3...v2.19.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.19.3...v2.19.4)

### Fixed

- fix(harness): wire verify:clarify-links, the gate the last landing declared but left unregistered (#1199) ([`cb5d981`](https://github.com/JLRoper/agent-worktree-gui/commit/cb5d981b480c6d1d8e48ce79950c1758279d70e9))

### Docs & tests

- docs: render the changelog - 1021 releases ([`c362782`](https://github.com/JLRoper/agent-worktree-gui/commit/c3627825cd9c9b1cf9635cfb729cc310837ede3d))

## v2.19.3 — 2026-12-08 · 2 commits

[`52e21ef`](https://github.com/JLRoper/agent-worktree-gui/commit/52e21ef245e2fde58bb424666a4e248be650533e) · [compare v2.19.2...v2.19.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.19.2...v2.19.3)

### Added

- feat(spawn): the legal forms succeed first try - a qualified row id, a dead run cleared, refusals before the cut (#1198) ([`52e21ef`](https://github.com/JLRoper/agent-worktree-gui/commit/52e21ef245e2fde58bb424666a4e248be650533e))

### Docs & tests

- docs: render the changelog - 1020 releases ([`dc01c6b`](https://github.com/JLRoper/agent-worktree-gui/commit/dc01c6b45f8c403958c3141407e167b7c571ab74))

## v2.19.2 — 2026-12-08 · 2 commits

[`363228e`](https://github.com/JLRoper/agent-worktree-gui/commit/363228ea72c08866c946165db7d3661cc2049426) · [compare v2.19.1...v2.19.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.19.1...v2.19.2)

### Fixed

- fix(clarify): the Clarify popup draws a question's links through the one linkifier (#1197) ([`363228e`](https://github.com/JLRoper/agent-worktree-gui/commit/363228ea72c08866c946165db7d3661cc2049426))

### Docs & tests

- docs: render the changelog - 1019 releases ([`32bacd5`](https://github.com/JLRoper/agent-worktree-gui/commit/32bacd5d06c4cecdf9db35cf467d7d3a5e271fdc))

## v2.19.1 — 2026-12-08 · 4 commits

[`bdaac3a`](https://github.com/JLRoper/agent-worktree-gui/commit/bdaac3ac5b8c156611bfc07a4c620ae6fd92f392) · [compare v2.19.0...v2.19.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.19.0...v2.19.1)

### Fixed

- fix(clarify): the Ctrl+Y chord sits above Ctrl+I, so the existing slices stay one listener ([`9553b3c`](https://github.com/JLRoper/agent-worktree-gui/commit/9553b3cd9c7999a670372e37309683de73a55d83))
- fix(board): the chart's header pins under the card's measured head, not 57px (#1196) ([`bdaac3a`](https://github.com/JLRoper/agent-worktree-gui/commit/bdaac3ac5b8c156611bfc07a4c620ae6fd92f392))

### Docs & tests

- docs: render the changelog - 1018 releases ([`75b0ab7`](https://github.com/JLRoper/agent-worktree-gui/commit/75b0ab764927eed61a5023c2021bed658be9fada))

### Other

- chore: render the pipeline map at 2.19.0 ([`f21985f`](https://github.com/JLRoper/agent-worktree-gui/commit/f21985f3d3a4eff259f426028f2285e6bccd26a0))

## v2.19.0 — 2026-12-08 · 3 commits

[`d6eed7c`](https://github.com/JLRoper/agent-worktree-gui/commit/d6eed7ce0d7365f899e839ecd424a89aba82504c) · [compare v2.18.1...v2.19.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.18.1...v2.19.0)

### Added

- feat(clarify): Ctrl+Y opens the popup's search box from anywhere, caret at its end ([`c3802f9`](https://github.com/JLRoper/agent-worktree-gui/commit/c3802f940540ba5a51bf6f5d63fb9260b370a2ed))

### Docs & tests

- docs: render the changelog - 1017 releases ([`8285720`](https://github.com/JLRoper/agent-worktree-gui/commit/82857206fa3472ff06a3f49851e13e12c13efcae))

### Other

- chore: 2.19.0 - the version this landing carries ([`d6eed7c`](https://github.com/JLRoper/agent-worktree-gui/commit/d6eed7ce0d7365f899e839ecd424a89aba82504c))

## v2.18.1 — 2026-12-08 · 6 commits

[`d533226`](https://github.com/JLRoper/agent-worktree-gui/commit/d5332266a9106a2c6665607a78a1ed37e6287a77) · [compare v2.17.4...v2.18.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.17.4...v2.18.1)

### Added

- feat(spawn): a refused line names its remedy, and the dry run runs the cut's own plan (#1193) ([`d533226`](https://github.com/JLRoper/agent-worktree-gui/commit/d5332266a9106a2c6665607a78a1ed37e6287a77))

### Fixed

- fix(panel): relaunch an abnormal panel exit inside the supervisor, and let a silent death name itself (#1194) ([`ad61c8c`](https://github.com/JLRoper/agent-worktree-gui/commit/ad61c8c4ecc286eb7dce6f0d71c295ff97245403))

### Docs & tests

- docs: render the changelog - 1016 releases ([`05c1eb2`](https://github.com/JLRoper/agent-worktree-gui/commit/05c1eb24a06db13e358a439afd18fb808b104aac))
- docs(reports): the SPAWN refusal corpus, 58 records classified (#1190) ([`7a1a8ca`](https://github.com/JLRoper/agent-worktree-gui/commit/7a1a8ca8007a23968c816cf0cc2340780393c59c))
- docs: table every refusal a SPAWN line can hit at 2.17.2 (#1191) ([`a936272`](https://github.com/JLRoper/agent-worktree-gui/commit/a9362725e114894602b94e01bd64ea83e0d91434))
- docs: the SPAWN form matrix at 2.17.2 - 24 lines, 24 parsed, 2 green ones the cut refuses (#1192) ([`850d18b`](https://github.com/JLRoper/agent-worktree-gui/commit/850d18b47480bf6813cdceb4eaf56415e89790c7))

## v2.17.4 — 2026-12-08 · 4 commits

[`2a7d715`](https://github.com/JLRoper/agent-worktree-gui/commit/2a7d715e15ef21f7515b2875e404cdc3dad188c2) · [compare v2.17.3...v2.17.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.17.3...v2.17.4)

### Fixed

- fix(board): the first project starts on the card's 18px gap ([`59aac1a`](https://github.com/JLRoper/agent-worktree-gui/commit/59aac1a02523d80d5ed46e5c0f638e7ababa09cc))

### Docs & tests

- docs: render the changelog - 1015 releases ([`6430844`](https://github.com/JLRoper/agent-worktree-gui/commit/6430844b36dacffdde512664819dea8c7301d1a3))

### Other

- chore: the rendered changelog's made-up C:/trees fixture root is named in the absolute-path guard ([`df28bc8`](https://github.com/JLRoper/agent-worktree-gui/commit/df28bc87fb99e94134b37d479b4346e89b06fd1c))
- chore: 2.17.4 - the version this landing carries ([`2a7d715`](https://github.com/JLRoper/agent-worktree-gui/commit/2a7d715e15ef21f7515b2875e404cdc3dad188c2))

## v2.17.3 — 2026-12-08 · 5 commits

[`6221739`](https://github.com/JLRoper/agent-worktree-gui/commit/62217390ddb51b0fbf9043a02661c02541f4a71e) · [compare v2.17.2...v2.17.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.17.2...v2.17.3)

### Added

- feat(gateway): a run whose profile is unserved parks with a hold that names it, not a dead run ([`0514b4b`](https://github.com/JLRoper/agent-worktree-gui/commit/0514b4b62bf5f9ef39acd0c922eda7d3266da880))

### Docs & tests

- docs: render the changelog - 1014 releases ([`cba5324`](https://github.com/JLRoper/agent-worktree-gui/commit/cba5324a951bf8ccbcceb20b4a483c2874bae727))
- test(gateway): the five profile drills, the restored card, and the drill the reader can run ([`0d77c40`](https://github.com/JLRoper/agent-worktree-gui/commit/0d77c406c9f33683a15758ab6ee9edf27e7f55da))

### Other

- chore: render the pipeline map at 2.17.2 ([`ca6f2c2`](https://github.com/JLRoper/agent-worktree-gui/commit/ca6f2c26ba096f2b195866427985b6446a4dcac5))
- chore: 2.17.3 - the version this landing carries ([`6221739`](https://github.com/JLRoper/agent-worktree-gui/commit/62217390ddb51b0fbf9043a02661c02541f4a71e))

## v2.17.2 — 2026-12-08 · 4 commits

[`c87772c`](https://github.com/JLRoper/agent-worktree-gui/commit/c87772cb47cbf4f3fb9701413d03738b3ea3b173) · [compare v2.17.1...v2.17.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.17.1...v2.17.2)

### Fixed

- fix(gateway): one door resolver for every request, and a run answers on the base that accepted it ([`d843e7f`](https://github.com/JLRoper/agent-worktree-gui/commit/d843e7f92a95d3dc1f10af99b159fe3b4e7802d1))

### Docs & tests

- docs: render the changelog - 1013 releases ([`b0dd2fb`](https://github.com/JLRoper/agent-worktree-gui/commit/b0dd2fb8b0c2999addeff41d207b63ea995a2b26))

### Other

- chore: the command audit's made-up C:/trees fixtures are named in the absolute-path guard ([`580c8bf`](https://github.com/JLRoper/agent-worktree-gui/commit/580c8bf2f4166828af614815186c19c431dde311))
- chore: 2.17.2 - the version this landing carries ([`c87772c`](https://github.com/JLRoper/agent-worktree-gui/commit/c87772cb47cbf4f3fb9701413d03738b3ea3b173))

## v2.17.1 — 2026-12-08 · 5 commits

[`cb804ef`](https://github.com/JLRoper/agent-worktree-gui/commit/cb804ef6ea0effc5c75ac1064323c8c35a76f05f) · [compare v2.17.0...v2.17.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.17.0...v2.17.1)

### Fixed

- fix(assistant): a command warning names its verb once, and a lost SPAWN debt stays on the digest ([`2556c0d`](https://github.com/JLRoper/agent-worktree-gui/commit/2556c0d14c649d60b8df447f4ec746772319c5c5))

### Changed

- style: a plain hyphen in the audit's journal sentence, so the landing ships no long dash ([`08d18ad`](https://github.com/JLRoper/agent-worktree-gui/commit/08d18ad631ad0479e2800e44d5c46e1a5b356880))

### Other

- wip: salvaged from run run_4acd02022ffa4f6a84c1564b5692f055 ([`11be9d9`](https://github.com/JLRoper/agent-worktree-gui/commit/11be9d9dfb9004cfc663231bed4cad658070bdd5))
- wip: salvaged from run run_1346f2084c054907af87c63b2c8dd69d ([`21a13eb`](https://github.com/JLRoper/agent-worktree-gui/commit/21a13ebe85e28fa4b649c8048e95f3e6cb6504fc))
- chore: 2.17.1 - the version this landing carries ([`cb804ef`](https://github.com/JLRoper/agent-worktree-gui/commit/cb804ef6ea0effc5c75ac1064323c8c35a76f05f))

## v2.17.0 — 2026-12-08 · 2 commits

[`12ae450`](https://github.com/JLRoper/agent-worktree-gui/commit/12ae450b54f7aa002412d6db4143d9ce4165672e) · [compare v2.16.0...v2.17.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.16.0...v2.17.0)

### Added

- feat(clarify): a search box on the popup, through the board's one matcher (#1185) ([`12ae450`](https://github.com/JLRoper/agent-worktree-gui/commit/12ae450b54f7aa002412d6db4143d9ce4165672e))

### Docs & tests

- docs: render the changelog - 1011 releases ([`6be45dc`](https://github.com/JLRoper/agent-worktree-gui/commit/6be45dc35a2f827414bebcd8260d857ce699f3b3))

## v2.16.0 — 2026-12-08 · 3 commits

[`bbc965c`](https://github.com/JLRoper/agent-worktree-gui/commit/bbc965c0d099ccc77cf872e6b383ef164922edb9) · [compare v2.15.4...v2.16.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.15.4...v2.16.0)

### Fixed

- fix(open-file): open a question's file wherever it was written, and drop the roots gate ([`1e6ee76`](https://github.com/JLRoper/agent-worktree-gui/commit/1e6ee7611f405883c754a1c5e6f19868d60b3603))

### Docs & tests

- docs: render the changelog - 1010 releases ([`f71e196`](https://github.com/JLRoper/agent-worktree-gui/commit/f71e1966966dc091883dff30bfd1213bb374906b))

### Other

- chore: 2.16.0 - the version this landing carries ([`bbc965c`](https://github.com/JLRoper/agent-worktree-gui/commit/bbc965c0d099ccc77cf872e6b383ef164922edb9))

## v2.15.4 — 2026-12-08 · 3 commits

[`1ee157b`](https://github.com/JLRoper/agent-worktree-gui/commit/1ee157bc78edb46b25dd98e8ac8516b597b33611) · [compare v2.15.3...v2.15.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.15.3...v2.15.4)

### Docs & tests

- docs: render the changelog - 1009 releases ([`2be793a`](https://github.com/JLRoper/agent-worktree-gui/commit/2be793a614249d4bffa3f985f3fcabf42147200f))

### Other

- Give the assistant card a profile picker fed by the live served set ([`19928a6`](https://github.com/JLRoper/agent-worktree-gui/commit/19928a6769e95af6535530d0ad9bf6f23181426b))
- chore: 2.15.4 - the version this landing carries ([`1ee157b`](https://github.com/JLRoper/agent-worktree-gui/commit/1ee157bc78edb46b25dd98e8ac8516b597b33611))

## v2.15.3 — 2026-12-08 · 5 commits

[`f9767bf`](https://github.com/JLRoper/agent-worktree-gui/commit/f9767bfc334d7e0ea6abb7b15d2f67cc130ceeaf) · [compare v2.15.2...v2.15.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.15.2...v2.15.3)

### Fixed

- fix(spawn): a SPAWN FROM cut that asks records its tree, and the answer starts the worker on it ([`598b597`](https://github.com/JLRoper/agent-worktree-gui/commit/598b5973a3440fc56dad8e6061b4c5185fc6b9f5))

### Docs & tests

- docs(turns): name 2.15.2 in the row's report and its six CSS removal receipts ([`a956a8e`](https://github.com/JLRoper/agent-worktree-gui/commit/a956a8eb3131b01ad4262fa151b09bc3e4197612))
- docs: render the changelog - 1008 releases ([`8cfc56f`](https://github.com/JLRoper/agent-worktree-gui/commit/8cfc56fb865f198495981a84ccb754eeeb830948))
- test: stop the assistant's timers before the fixture's temp dir is removed ([`937b7fa`](https://github.com/JLRoper/agent-worktree-gui/commit/937b7fae4aed60fb2e898ce5554323c5bb41ffc0))

### Other

- chore: 2.15.3 - the version this landing carries ([`f9767bf`](https://github.com/JLRoper/agent-worktree-gui/commit/f9767bfc334d7e0ea6abb7b15d2f67cc130ceeaf))

## v2.15.2 — 2026-12-08 · 3 commits

[`fc75eca`](https://github.com/JLRoper/agent-worktree-gui/commit/fc75ecafd60dbee4e48f81353f7507b1f8fa2635) · [compare v2.15.0...v2.15.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.15.0...v2.15.2)

### Fixed

- fix(turns): a closed turn is the peek, whoever closed it ([`3a73974`](https://github.com/JLRoper/agent-worktree-gui/commit/3a739740e43d599cdc24c42db26b042a462fadae))

### Docs & tests

- docs: render the changelog - 1007 releases ([`e63b156`](https://github.com/JLRoper/agent-worktree-gui/commit/e63b156b6f326dbbb3ef247b707a646fb6c125d7))

### Other

- chore: 2.15.2 - the version this landing carries ([`fc75eca`](https://github.com/JLRoper/agent-worktree-gui/commit/fc75ecafd60dbee4e48f81353f7507b1f8fa2635))

## v2.15.0 — 2026-12-08 · 4 commits

[`2247a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/2247a5aa3b847d4dea78e0e9193d4e1f4f8ad728) · [compare v2.14.0...v2.15.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.14.0...v2.15.0)

### Added

- feat(jobs): every run records the gateway profile and base that served it, and both chips name it ([`6100cf4`](https://github.com/JLRoper/agent-worktree-gui/commit/6100cf45fee3a51485f0e04af7fc66e390a4ca8d))

### Docs & tests

- test(gateway): build the key reference from a temporary home, not a drive path ([`5fc77bd`](https://github.com/JLRoper/agent-worktree-gui/commit/5fc77bd48f6c2cd95f87f67f8c5e38ac1ab1d376))
- docs: render the changelog - 1006 releases ([`11b7b49`](https://github.com/JLRoper/agent-worktree-gui/commit/11b7b496fc8af9de5598122bd3aa042f2cec8567))

### Other

- chore: 2.15.0 - the version this landing carries ([`2247a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/2247a5aa3b847d4dea78e0e9193d4e1f4f8ad728))

## v2.14.0 — 2026-12-08 · 4 commits

[`08d2db2`](https://github.com/JLRoper/agent-worktree-gui/commit/08d2db2b8b091ccf697c7c1a743b756953bb5ec6) · [compare v2.13.1...v2.14.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.13.1...v2.14.0)

### Added

- feat(gateway): one gatewayProfile field and one resolver from a name to base and key ([`3cd8d2c`](https://github.com/JLRoper/agent-worktree-gui/commit/3cd8d2cd28bee485976cbe6bad6b90d62aa81085))

### Fixed

- fix(turnover): a turnover save drops the board text so the chip reads the branch just written ([`8f11388`](https://github.com/JLRoper/agent-worktree-gui/commit/8f1138863966d6523c02f23618d9eac510effa5b))

### Docs & tests

- docs: render the changelog - 1005 releases ([`03c48a7`](https://github.com/JLRoper/agent-worktree-gui/commit/03c48a7f3099d51e97a7c5ae2f8a57ad391ce238))

### Other

- chore: 2.14.0 - the version this landing carries ([`08d2db2`](https://github.com/JLRoper/agent-worktree-gui/commit/08d2db2b8b091ccf697c7c1a743b756953bb5ec6))

## v2.13.1 — 2026-12-07 · 3 commits

[`fe69b33`](https://github.com/JLRoper/agent-worktree-gui/commit/fe69b33c3821e2d44cae881f4852186a6f6e6a81) · [compare v2.13.0...v2.13.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.13.0...v2.13.1)

### Fixed

- fix(spawn): the derived turnover key carries the assistant whose queue holds the row ([`5684367`](https://github.com/JLRoper/agent-worktree-gui/commit/568436760fbaf0867396ed6dd0e04829617324fe))

### Docs & tests

- docs: render the changelog - 1004 releases ([`d2b9a14`](https://github.com/JLRoper/agent-worktree-gui/commit/d2b9a143af0ef73b60c20e5f308f5041582d7380))

### Other

- chore: 2.13.1 - the version this landing carries ([`fe69b33`](https://github.com/JLRoper/agent-worktree-gui/commit/fe69b33c3821e2d44cae881f4852186a6f6e6a81))

## v2.13.0 — 2026-12-07 · 3 commits

[`3db20b3`](https://github.com/JLRoper/agent-worktree-gui/commit/3db20b3b542d0a25f3eb4126a8cd15956e39bece) · [compare v2.12.2...v2.13.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.12.2...v2.13.0)

### Docs & tests

- docs: render the changelog - 1003 releases ([`373d467`](https://github.com/JLRoper/agent-worktree-gui/commit/373d46716e16eb747b9a3beb6665027d9687743e))

### Other

- Queue row 1035: a Force reload on the newer-build chip ([`635f5e0`](https://github.com/JLRoper/agent-worktree-gui/commit/635f5e073a2d3f3dabad5077e6ec8a4862485e1d))
- chore: 2.13.0 - the version this landing carries ([`3db20b3`](https://github.com/JLRoper/agent-worktree-gui/commit/3db20b3b542d0a25f3eb4126a8cd15956e39bece))

## v2.12.2 — 2026-12-07 · 3 commits

[`4f7f01e`](https://github.com/JLRoper/agent-worktree-gui/commit/4f7f01e2214f60bfe384e5d3fd99b2f4bcabe5b7) · [compare v2.12.1...v2.12.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.12.1...v2.12.2)

### Docs & tests

- docs: render the changelog - 1002 releases ([`f062daf`](https://github.com/JLRoper/agent-worktree-gui/commit/f062daf3671df21ee5a109d14dae20d83b73c7a7))

### Other

- Queue row 1023: a running turn's console ends on its answer ([`4bd037e`](https://github.com/JLRoper/agent-worktree-gui/commit/4bd037e2509ae5e7a4d5dfbbee3787847f949515))
- chore: 2.12.2 - the version this landing carries ([`4f7f01e`](https://github.com/JLRoper/agent-worktree-gui/commit/4f7f01e2214f60bfe384e5d3fd99b2f4bcabe5b7))

## v2.12.1 — 2026-12-07 · 5 commits

[`298d55f`](https://github.com/JLRoper/agent-worktree-gui/commit/298d55f498ab533ba089f0f8ac14b583b0666d40) · [compare v2.12.0...v2.12.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.12.0...v2.12.1)

### Docs & tests

- docs: render the changelog - 1001 releases ([`686f09b`](https://github.com/JLRoper/agent-worktree-gui/commit/686f09bb824ebf1f39abcac0892d479189400374))
- docs: the row 1022 report cites the gateway module relatively and names the landing version ([`2c6ed09`](https://github.com/JLRoper/agent-worktree-gui/commit/2c6ed09bc59acf00eed2e1c8af53c41f64406782))

### Other

- stranded: keep the pinned sweep class and re-pin the sheet the chip changed ([`25e03a6`](https://github.com/JLRoper/agent-worktree-gui/commit/25e03a68e5ca3dac42da92bc5b2fb79c8f7c1502))
- Queue row 1022: the reaper asks the gateway before it stops a live run ([`831e79f`](https://github.com/JLRoper/agent-worktree-gui/commit/831e79f647b4f63e3db01b08f93dc7dd2161bd8f))
- chore: 2.12.1 - the version this landing carries ([`298d55f`](https://github.com/JLRoper/agent-worktree-gui/commit/298d55f498ab533ba089f0f8ac14b583b0666d40))

## v2.12.0 — 2026-12-07 · 3 commits

[`2f501ed`](https://github.com/JLRoper/agent-worktree-gui/commit/2f501edd1ac7bb9e4e87a9313e364f0df2f96f52) · [compare v2.11.18...v2.12.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.18...v2.12.0)

### Docs & tests

- docs: render the changelog - 1000 releases ([`37f8402`](https://github.com/JLRoper/agent-worktree-gui/commit/37f84020ddeb53324197c1f06d0d2c825f440149))

### Other

- api: POST /api/jobs/stop, the stranded sweep, and the approvals re-ask ([`3ec5dfb`](https://github.com/JLRoper/agent-worktree-gui/commit/3ec5dfb0aa66d291afdd2c00446cd514c811d9c9))
- chore: 2.12.0 - the version this landing carries ([`2f501ed`](https://github.com/JLRoper/agent-worktree-gui/commit/2f501edd1ac7bb9e4e87a9313e364f0df2f96f52))

## v2.11.18 — 2026-12-07 · 2 commits

[`32a4aaa`](https://github.com/JLRoper/agent-worktree-gui/commit/32a4aaaa7543a4a7bd462ef78d16d77d9e4c467c) · [compare v2.11.17...v2.11.18](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.17...v2.11.18)

### Docs & tests

- docs: render the changelog - 999 releases ([`9324515`](https://github.com/JLRoper/agent-worktree-gui/commit/9324515fcb8a7660f2770e8b5aeb63f14bfad04c))

### Other

- Queue row 1021: a settled turn ends on its answer, not on a thought (2.11.18) (#1173) ([`32a4aaa`](https://github.com/JLRoper/agent-worktree-gui/commit/32a4aaaa7543a4a7bd462ef78d16d77d9e4c467c))

## v2.11.17 — 2026-12-07 · 3 commits

[`01b2f92`](https://github.com/JLRoper/agent-worktree-gui/commit/01b2f92b88d46abf4b31b256471fc04b8a186c5e) · [compare v2.11.16...v2.11.17](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.16...v2.11.17)

### Docs & tests

- docs: render the changelog - 998 releases ([`62c53e2`](https://github.com/JLRoper/agent-worktree-gui/commit/62c53e2f493b22ad76a5a782489994fa09780c2d))

### Other

- Queue row 1020: the cadence is writable, and a park that names no hold needs a person ([`b6add68`](https://github.com/JLRoper/agent-worktree-gui/commit/b6add68c232fa4cca0c90a7fec3303556e1f1084))
- chore: 2.11.17 - the version this landing carries ([`01b2f92`](https://github.com/JLRoper/agent-worktree-gui/commit/01b2f92b88d46abf4b31b256471fc04b8a186c5e))

## v2.11.16 — 2026-12-06 · 2 commits

[`82695db`](https://github.com/JLRoper/agent-worktree-gui/commit/82695db2bb614ab0131683e19c13c0b45c005af6) · [compare v2.11.15...v2.11.16](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.15...v2.11.16)

### Docs & tests

- docs: render the changelog - 997 releases ([`188ecce`](https://github.com/JLRoper/agent-worktree-gui/commit/188ecce41b08576eabce0c127542dc7aca042c95))

### Other

- Queue row 1018: a RESTART line is carried once, not on every boot (2.11.16) (#1171) ([`82695db`](https://github.com/JLRoper/agent-worktree-gui/commit/82695db2bb614ab0131683e19c13c0b45c005af6))

## v2.11.15 — 2026-12-06 · 2 commits

[`f44a34b`](https://github.com/JLRoper/agent-worktree-gui/commit/f44a34bb916a77effcb4f195ad88f84667d95462) · [compare v2.11.14...v2.11.15](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.14...v2.11.15)

### Docs & tests

- docs: render the changelog - 996 releases ([`3d31a95`](https://github.com/JLRoper/agent-worktree-gui/commit/3d31a9501133bcd3d9edca29467f789bc982493d))

### Other

- Queue row 1000: the changed set bounded, and a kill that takes its children (2.11.15) ([`f44a34b`](https://github.com/JLRoper/agent-worktree-gui/commit/f44a34bb916a77effcb4f195ad88f84667d95462))

## v2.11.14 — 2026-12-06 · 2 commits

[`7fd2d32`](https://github.com/JLRoper/agent-worktree-gui/commit/7fd2d32afaa15504ae354d883e2976b05d11fbcf) · [compare v2.11.13...v2.11.14](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.13...v2.11.14)

### Docs & tests

- docs: render the changelog - 995 releases ([`f0b5fa4`](https://github.com/JLRoper/agent-worktree-gui/commit/f0b5fa46dacae22548c5675e4a95ee39d467e5b3))

### Other

- Queue row 1016: the project word off the meta row, the three chips on one 14px line (2.11.14) (#1169) ([`7fd2d32`](https://github.com/JLRoper/agent-worktree-gui/commit/7fd2d32afaa15504ae354d883e2976b05d11fbcf))

## v2.11.13 — 2026-12-06 · 2 commits

[`d515cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/d515cb5e5d6e67391197758efd43a797293328ee) · [compare v2.11.12...v2.11.13](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.12...v2.11.13)

### Docs & tests

- docs: render the changelog - 994 releases ([`c68dd54`](https://github.com/JLRoper/agent-worktree-gui/commit/c68dd545c7e4e3b5694c1067a604ecd9f8eed6d0))

### Other

- Row 1010: the head path ink climbs with the panel contrast scale (2.11.13) (#1167) ([`d515cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/d515cb5e5d6e67391197758efd43a797293328ee))

## v2.11.12 — 2026-12-06 · 2 commits

[`fcb0d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/fcb0d6ed5968763c432f85544db878aab1a8b591) · [compare v2.11.10...v2.11.12](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.10...v2.11.12)

### Docs & tests

- docs: render the changelog - 993 releases ([`4356d7a`](https://github.com/JLRoper/agent-worktree-gui/commit/4356d7a0199d432d098418eb1f505ebac9a95fb3))

### Other

- Row 1007: the UNMERGED chip keeps its roll-up marker at every real count (2.11.12) (#1168) ([`fcb0d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/fcb0d6ed5968763c432f85544db878aab1a8b591))

## v2.11.10 — 2026-12-06 · 2 commits

[`1e0df28`](https://github.com/JLRoper/agent-worktree-gui/commit/1e0df284cf289a963544c73d782d773baac4e51b) · [compare v2.11.8...v2.11.10](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.8...v2.11.10)

### Docs & tests

- docs: render the changelog - 992 releases ([`b256189`](https://github.com/JLRoper/agent-worktree-gui/commit/b2561893e6f77301be96b3e39020e2f43d9e1c8b))

### Other

- verify-console-height: the two inherited fold checks and the drag that never landed (2.11.10) (#1166) ([`1e0df28`](https://github.com/JLRoper/agent-worktree-gui/commit/1e0df284cf289a963544c73d782d773baac4e51b))

## v2.11.8 — 2026-12-06 · 2 commits

[`7e4603a`](https://github.com/JLRoper/agent-worktree-gui/commit/7e4603aa9941c517a608a6827ce0b62995232d25) · [compare v2.11.7...v2.11.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.7...v2.11.8)

### Docs & tests

- docs: render the changelog - 991 releases ([`316d05f`](https://github.com/JLRoper/agent-worktree-gui/commit/316d05f65ae1e8fdfee51d3605e195b472c09313))

### Other

- Queue row 1009: the initiative and pipeline chips on the meta row, the disclosure last (2.11.8) (#1165) ([`7e4603a`](https://github.com/JLRoper/agent-worktree-gui/commit/7e4603aa9941c517a608a6827ce0b62995232d25))

## v2.11.7 — 2026-12-06 · 2 commits

[`c19e7ae`](https://github.com/JLRoper/agent-worktree-gui/commit/c19e7ae1dfc640ae32082e54b70bfd347c70ad36) · [compare v2.11.6...v2.11.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.6...v2.11.7)

### Docs & tests

- docs: render the changelog - 990 releases ([`f51e7ba`](https://github.com/JLRoper/agent-worktree-gui/commit/f51e7babc65ae11b2801db7722a0cb15eb7e9d7c))

### Other

- Row 1008: the initiative-branch-link gate reads the tab's tokens and the row's keyboard walk (2.11.7) (#1164) ([`c19e7ae`](https://github.com/JLRoper/agent-worktree-gui/commit/c19e7ae1dfc640ae32082e54b70bfd347c70ad36))

## v2.11.6 — 2026-12-06 · 2 commits

[`44249e0`](https://github.com/JLRoper/agent-worktree-gui/commit/44249e0760f169619da93703fa5062d8558f4299) · [compare v2.11.5...v2.11.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.5...v2.11.6)

### Docs & tests

- docs: render the changelog - 989 releases ([`7eee242`](https://github.com/JLRoper/agent-worktree-gui/commit/7eee2422f04b1b2cf5e7b7375114555552120fd6))

### Other

- Row 982 T1.3: paths and helper lines at #8a94a6, the badge at 5.02 to 1 (#1163) ([`44249e0`](https://github.com/JLRoper/agent-worktree-gui/commit/44249e0760f169619da93703fa5062d8558f4299))

## v2.11.5 — 2026-12-05 · 2 commits

[`b1a70ec`](https://github.com/JLRoper/agent-worktree-gui/commit/b1a70ec9d751a8463bf08c014a88a76ef0d95882) · [compare v2.11.4...v2.11.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.4...v2.11.5)

### Docs & tests

- docs: render the changelog - 988 releases ([`9328b53`](https://github.com/JLRoper/agent-worktree-gui/commit/9328b53e1bf8aba45c7208e722c71a235ff4d8a7))

### Other

- Fix the board-header gate's path fix (2.11.5) (#1162) ([`b1a70ec`](https://github.com/JLRoper/agent-worktree-gui/commit/b1a70ec9d751a8463bf08c014a88a76ef0d95882))

## v2.11.4 — 2026-12-05 · 2 commits

[`c0deeb9`](https://github.com/JLRoper/agent-worktree-gui/commit/c0deeb9f3614ee897d967f03b75c52101f1076b6) · [compare v2.11.3...v2.11.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.3...v2.11.4)

### Docs & tests

- docs: render the changelog - 987 releases ([`ae2cc78`](https://github.com/JLRoper/agent-worktree-gui/commit/ae2cc78b9f1cd4b77198df2512976230b8228b11))

### Other

- Row 980 T1.2: every board header keeps its label, and the card scrolls (#1161) ([`c0deeb9`](https://github.com/JLRoper/agent-worktree-gui/commit/c0deeb9f3614ee897d967f03b75c52101f1076b6))

## v2.11.3 — 2026-12-05 · 2 commits

[`499c011`](https://github.com/JLRoper/agent-worktree-gui/commit/499c0117bbf164a4834575d394e9973d6468b625) · [compare v2.11.2...v2.11.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.2...v2.11.3)

### Docs & tests

- docs: render the changelog - 986 releases ([`8d34ea7`](https://github.com/JLRoper/agent-worktree-gui/commit/8d34ea77f3f9bd100aaf193bb00d3d7c64baac22))

### Other

- Queue row 1002: the audit-shaped row at 109px, its note and fold on the meta line (#1160) ([`499c011`](https://github.com/JLRoper/agent-worktree-gui/commit/499c0117bbf164a4834575d394e9973d6468b625))

## v2.11.2 — 2026-12-05 · 2 commits

[`01a3e44`](https://github.com/JLRoper/agent-worktree-gui/commit/01a3e445cc46772f9a29ed2574f61d523f758aaf) · [compare v2.11.1...v2.11.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.1...v2.11.2)

### Added

- feat(initiatives): the wave's press sentence opens the wave (row 1001) (#1159) ([`01a3e44`](https://github.com/JLRoper/agent-worktree-gui/commit/01a3e445cc46772f9a29ed2574f61d523f758aaf))

### Docs & tests

- docs: render the changelog - 985 releases ([`5c4c7fa`](https://github.com/JLRoper/agent-worktree-gui/commit/5c4c7fa4a3a2123a87b75167a5311cbc2cfaaee7))

## v2.11.1 — 2026-12-05 · 2 commits

[`d7e1a23`](https://github.com/JLRoper/agent-worktree-gui/commit/d7e1a23f974e3c5bdb492755623faed9f84d5aed) · [compare v2.11.0...v2.11.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.11.0...v2.11.1)

### Docs & tests

- docs: render the changelog - 984 releases ([`070dba1`](https://github.com/JLRoper/agent-worktree-gui/commit/070dba17b33a5526f797664cc91bd0284e9541a4))

### Other

- Queue row 978: the title on its own 13px line, a two-line clamp and a meta line (#1158) ([`d7e1a23`](https://github.com/JLRoper/agent-worktree-gui/commit/d7e1a23f974e3c5bdb492755623faed9f84d5aed))

## v2.11.0 — 2026-12-05 · 2 commits

[`e74a7f1`](https://github.com/JLRoper/agent-worktree-gui/commit/e74a7f1107ff4e37b77dd09d281b3bfd036801ab) · [compare v2.10.11...v2.11.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.11...v2.11.0)

### Added

- feat(initiatives): a filing writes the owner assistant and the tree (row 994) (#1156) ([`e74a7f1`](https://github.com/JLRoper/agent-worktree-gui/commit/e74a7f1107ff4e37b77dd09d281b3bfd036801ab))

### Docs & tests

- docs: render the changelog - 983 releases ([`c074ef2`](https://github.com/JLRoper/agent-worktree-gui/commit/c074ef2f075bbf6a49e619dedc0fee4d2a36bab5))

## v2.10.11 — 2026-12-05 · 2 commits

[`033a023`](https://github.com/JLRoper/agent-worktree-gui/commit/033a023136bbb2b22570d3dea4cadeda5fc0bbae) · [compare v2.10.10...v2.10.11](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.10...v2.10.11)

### Docs & tests

- docs: render the changelog - 982 releases ([`0f9051b`](https://github.com/JLRoper/agent-worktree-gui/commit/0f9051bbed35a83bb8eec081c4801df05d9d6448))

### Other

- The Unattached agents card opens only on its own click (#1155) ([`033a023`](https://github.com/JLRoper/agent-worktree-gui/commit/033a023136bbb2b22570d3dea4cadeda5fc0bbae))

## v2.10.10 — 2026-12-05 · 2 commits

[`47db490`](https://github.com/JLRoper/agent-worktree-gui/commit/47db49041e8871da03ab86b2d9cc6ea8fd13a96a) · [compare v2.10.8...v2.10.10](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.8...v2.10.10)

### Added

- feat(waves): the whole wave summary folds its own wave (#1157) ([`47db490`](https://github.com/JLRoper/agent-worktree-gui/commit/47db49041e8871da03ab86b2d9cc6ea8fd13a96a))

### Docs & tests

- docs: render the changelog - 981 releases ([`4235cbf`](https://github.com/JLRoper/agent-worktree-gui/commit/4235cbf1eae01020a88d5da90c912111b2b5b593))

## v2.10.8 — 2026-12-05 · 4 commits

[`b968e2f`](https://github.com/JLRoper/agent-worktree-gui/commit/b968e2fa98a9c7bab1597f06dac2ead983b457d8) · [compare v2.10.7...v2.10.8](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.7...v2.10.8)

### Docs & tests

- docs(uiux): the 2.10.7 parity record, the reference shots and the page that reads them ([`a377b77`](https://github.com/JLRoper/agent-worktree-gui/commit/a377b77ac69d43c2aee156ee5d868d22dacc3a0d))
- docs: render the changelog - 980 releases ([`8df65db`](https://github.com/JLRoper/agent-worktree-gui/commit/8df65dbaec9147b15f6bf0b537e67ee46d86306b))

### Other

- Row 992: a row filed under a wave shows its initiative chip ([`cfb0392`](https://github.com/JLRoper/agent-worktree-gui/commit/cfb039222cc9a3505f1751dee67d6a970423c5f4))
- chore: 2.10.8 - the version this landing carries ([`b968e2f`](https://github.com/JLRoper/agent-worktree-gui/commit/b968e2fa98a9c7bab1597f06dac2ead983b457d8))

## v2.10.7 — 2026-12-05 · 5 commits

[`cda7161`](https://github.com/JLRoper/agent-worktree-gui/commit/cda71616a350dd050fee16f5ad5887e4aae52381) · [compare v2.10.6...v2.10.7](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.6...v2.10.7)

### Added

- feat(measure): the parity assert reproduces the audit's 28 measurements ([`cda7161`](https://github.com/JLRoper/agent-worktree-gui/commit/cda71616a350dd050fee16f5ad5887e4aae52381))

### Docs & tests

- docs: render the changelog - 979 releases ([`38eb032`](https://github.com/JLRoper/agent-worktree-gui/commit/38eb032e72edaa41415303e5e6a6e4bc55f35452))
- docs: freeze the 2.6.3 UI/UX audit and add the measurement harness ([`31378aa`](https://github.com/JLRoper/agent-worktree-gui/commit/31378aaf1ca24bc68ba5d8b7e7f5d9721b3a9d48))
- docs: the wave 0 baseline page, the reference shots and the parity record ([`35e3560`](https://github.com/JLRoper/agent-worktree-gui/commit/35e3560af3dfc01fd5e0293a0fa740edf122891a))

### Other

- wip: salvaged from run run_3269365f49b8498abfd21276ca411752 ([`d8a0703`](https://github.com/JLRoper/agent-worktree-gui/commit/d8a0703ecc5535aef7185ad6dfa2c19b7b925d55))

## v2.10.6 — 2026-12-05 · 2 commits

[`8f0c657`](https://github.com/JLRoper/agent-worktree-gui/commit/8f0c6574e7a1e621cc6915e6615c4f4a41a0b4e5) · [compare v2.10.5...v2.10.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.5...v2.10.6)

### Docs & tests

- docs: render the changelog - 978 releases ([`30b7dd4`](https://github.com/JLRoper/agent-worktree-gui/commit/30b7dd49a7cd1993c74387c55f14272026c499ec))

### Other

- A dirty worktree warns on a new worker, never refuses one (row 989) (#1152) ([`8f0c657`](https://github.com/JLRoper/agent-worktree-gui/commit/8f0c6574e7a1e621cc6915e6615c4f4a41a0b4e5))

## v2.10.5 — 2026-12-05 · 2 commits

[`c28d5bf`](https://github.com/JLRoper/agent-worktree-gui/commit/c28d5bfb95865d0eabb36ef8fa75801ae9691a90) · [compare v2.10.4...v2.10.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.4...v2.10.5)

### Fixed

- fix(assistant): every RULE line ends with one visible outcome (#1151) ([`c28d5bf`](https://github.com/JLRoper/agent-worktree-gui/commit/c28d5bfb95865d0eabb36ef8fa75801ae9691a90))

### Docs & tests

- docs: render the changelog - 977 releases ([`76b6adc`](https://github.com/JLRoper/agent-worktree-gui/commit/76b6adc0f4eb1bd51e92c9146b9538cadcd49096))

## v2.10.4 — 2026-12-05 · 2 commits

[`a9f59f5`](https://github.com/JLRoper/agent-worktree-gui/commit/a9f59f5abeb9192f3b2bc6fe7808d88ff92dd061) · [compare v2.10.2...v2.10.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.2...v2.10.4)

### Docs & tests

- docs: render the changelog - 976 releases ([`8a88d74`](https://github.com/JLRoper/agent-worktree-gui/commit/8a88d745f6cc995ead9ed557472dd5f0a7fb40bc))

### Other

- Row 984: the read-only Initiatives view selects nothing, and its fields still do (#1150) ([`a9f59f5`](https://github.com/JLRoper/agent-worktree-gui/commit/a9f59f5abeb9192f3b2bc6fe7808d88ff92dd061))

## v2.10.2 — 2026-12-05 · 3 commits

[`ada5257`](https://github.com/JLRoper/agent-worktree-gui/commit/ada5257cc98ac973c865bcf340e9ee3405672413) · [compare v2.10.1...v2.10.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.1...v2.10.2)

### Fixed

- fix(watchdog): a report about a report is a no-op, never a quoted chain ([`ada5257`](https://github.com/JLRoper/agent-worktree-gui/commit/ada5257cc98ac973c865bcf340e9ee3405672413))

### Docs & tests

- docs: name the checkout relatively in the sweep page, so the pre-push path gate passes ([`1369260`](https://github.com/JLRoper/agent-worktree-gui/commit/1369260d73b1f737462ae945d1eaca6b80fc7485))
- docs: render the changelog - 975 releases ([`b509472`](https://github.com/JLRoper/agent-worktree-gui/commit/b509472f20492e24e8013fa56153fc3ab731deda))

## v2.10.1 — 2026-12-05 · 5 commits

[`f21dcc7`](https://github.com/JLRoper/agent-worktree-gui/commit/f21dcc70967012b0a6a84108f78e7202ff094daa) · [compare v2.10.0...v2.10.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.10.0...v2.10.1)

### Docs & tests

- docs: the report names the version the landing carries (2.10.0) ([`dd4fced`](https://github.com/JLRoper/agent-worktree-gui/commit/dd4fced15afe8553252e158ca4d7f59a0f65962d))
- test: the fixture trees are relative, and the report names no folder of mine ([`d343cfb`](https://github.com/JLRoper/agent-worktree-gui/commit/d343cfb91fa7a7f0d1071e9159a1e2e81a5b8482))
- docs: render the changelog - 974 releases ([`dd622b9`](https://github.com/JLRoper/agent-worktree-gui/commit/dd622b9bdd8464d0635df7812c953c4fb8ca4ec9))
- docs: the row 788 sweep - 8 trees and 1 branch deleted, 65 trees kept with their numbers ([`8007be7`](https://github.com/JLRoper/agent-worktree-gui/commit/8007be7bf63eaf5e23245be0e7b30c2c8e19bd05))

### Other

- chore: 2.10.1 - the version this landing carries ([`f21dcc7`](https://github.com/JLRoper/agent-worktree-gui/commit/f21dcc70967012b0a6a84108f78e7202ff094daa))

## v2.10.0 — 2026-12-05 · 5 commits

[`26a76f7`](https://github.com/JLRoper/agent-worktree-gui/commit/26a76f722d7772d538a4972dd0e6a2b7d58efa1a) · [compare v2.9.0...v2.10.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.9.0...v2.10.0)

### Fixed

- fix(harness): wire verify:initiatives-find-hotkey, the live gate main landed without its script ([`06ecc1f`](https://github.com/JLRoper/agent-worktree-gui/commit/06ecc1fdd3b427bb73bacc50d87b84b225b65cf2))

### Docs & tests

- docs: render the changelog - 973 releases ([`1fb3300`](https://github.com/JLRoper/agent-worktree-gui/commit/1fb3300069903bf79f49e7ac29dd2adbc4c4e913))
- docs: the row 975 report, with the counters measured and the press driven ([`6345ecd`](https://github.com/JLRoper/agent-worktree-gui/commit/6345ecdcb657d4fec22bdff42bf0c408c1b4d9a9))

### Other

- Row 975: the settle note, the unfiled counters and the cut's own filing ([`9df3ae7`](https://github.com/JLRoper/agent-worktree-gui/commit/9df3ae793f8599b5b837bcd1831b4c1f05337023))
- chore: 2.10.0 - the version this landing carries ([`26a76f7`](https://github.com/JLRoper/agent-worktree-gui/commit/26a76f722d7772d538a4972dd0e6a2b7d58efa1a))

## v2.9.0 — 2026-12-05 · 6 commits

[`987fe44`](https://github.com/JLRoper/agent-worktree-gui/commit/987fe44825f40636a2bc11119f0ba113bc62fca7) · [compare v2.8.0...v2.9.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.8.0...v2.9.0)

### Added

- feat(cleanup): an age floor, a removals-only apply, and a daily pass that is off by default ([`987186e`](https://github.com/JLRoper/agent-worktree-gui/commit/987186e142ca3cf23184fda4d9c4b0917c79243f))

### Docs & tests

- docs: render the changelog - 972 releases ([`42d2e70`](https://github.com/JLRoper/agent-worktree-gui/commit/42d2e7070afe84587e0681513982653f87aadca8))
- docs: the row 787 report - the age floor, the removals-only pass, and today's would-remove counts ([`47b4ce9`](https://github.com/JLRoper/agent-worktree-gui/commit/47b4ce9bba59b09447ff2bfc4570100bd29f0085))
- docs: the report names its projects, not a folder on one machine ([`76db210`](https://github.com/JLRoper/agent-worktree-gui/commit/76db210f06f59cb53676ad79a8b4934b38f8aa69))

### Other

- wip: salvaged from run run_89274002437a4c4b9c122d3fa34d8142 ([`c09e9fa`](https://github.com/JLRoper/agent-worktree-gui/commit/c09e9faadfee86dbc1c9aef35083d81b08799bf2))
- chore: 2.9.0 - the version this landing carries ([`987fe44`](https://github.com/JLRoper/agent-worktree-gui/commit/987fe44825f40636a2bc11119f0ba113bc62fca7))

## v2.8.0 — 2026-12-05 · 2 commits

[`97cc191`](https://github.com/JLRoper/agent-worktree-gui/commit/97cc191ed85f15472673a2954079abbbfbc60008) · [compare v2.6.4...v2.8.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.6.4...v2.8.0)

### Docs & tests

- docs: render the changelog - 971 releases ([`1ac1861`](https://github.com/JLRoper/agent-worktree-gui/commit/1ac1861ec516efa621713e05028290995472f7a6))

### Other

- Row 973: Ctrl+I opens the Initiatives search from anywhere outside a contenteditable (#1146) ([`97cc191`](https://github.com/JLRoper/agent-worktree-gui/commit/97cc191ed85f15472673a2954079abbbfbc60008))

## v2.6.4 — 2026-12-05 · 4 commits

[`f1c8050`](https://github.com/JLRoper/agent-worktree-gui/commit/f1c805001a45e8ec425cec30e2ede7f8636c6cbe) · [compare v2.6.3...v2.6.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.6.3...v2.6.4)

### Docs & tests

- docs: render the changelog - 970 releases ([`811d128`](https://github.com/JLRoper/agent-worktree-gui/commit/811d128fd566d939d8eb1400a041943df17f6265))
- docs: the row 968 report, with the red run and the mover named ([`c2d1fa5`](https://github.com/JLRoper/agent-worktree-gui/commit/c2d1fa58dab3df536654c82867e03651a8d63b1a))

### Other

- Row 968: a human submit lands its own card and never moves the page ([`2856294`](https://github.com/JLRoper/agent-worktree-gui/commit/2856294f3dcd5d1ba97c57fa88d8d94c1cfc9602))
- chore: 2.6.4 - the version this landing carries ([`f1c8050`](https://github.com/JLRoper/agent-worktree-gui/commit/f1c805001a45e8ec425cec30e2ede7f8636c6cbe))

## v2.6.3 — 2026-12-05 · 3 commits

[`c4f6c8f`](https://github.com/JLRoper/agent-worktree-gui/commit/c4f6c8f60b28b3525815844c21ad97885de4f6f0) · [compare v2.6.2...v2.6.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.6.2...v2.6.3)

### Docs & tests

- docs: render the changelog - 969 releases ([`759f6da`](https://github.com/JLRoper/agent-worktree-gui/commit/759f6dadd24d5cc2dd766e603291703da138f42e))
- docs: the turnover container sweep for row 786 ([`ae09621`](https://github.com/JLRoper/agent-worktree-gui/commit/ae09621c60d08612954cf74539020a69140f6650))

### Other

- chore: 2.6.3 - the version this landing carries ([`c4f6c8f`](https://github.com/JLRoper/agent-worktree-gui/commit/c4f6c8f60b28b3525815844c21ad97885de4f6f0))

## v2.6.2 — 2026-12-04 · 1 commit

[`8729f55`](https://github.com/JLRoper/agent-worktree-gui/commit/8729f559f31d25ed2b658062147b4763b0ce0851) · [compare v2.6.1...v2.6.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.6.1...v2.6.2)

### Docs & tests

- docs: render the changelog - 968 releases (#1142) ([`8729f55`](https://github.com/JLRoper/agent-worktree-gui/commit/8729f559f31d25ed2b658062147b4763b0ce0851))

## v2.6.1 — 2026-12-04 · 2 commits

[`7f5e436`](https://github.com/JLRoper/agent-worktree-gui/commit/7f5e436db445fa5c6fa7837f20969886b45ca9eb) · [compare v2.6.0...v2.6.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.6.0...v2.6.1)

### Docs & tests

- docs: render the changelog - 967 releases ([`fa7751f`](https://github.com/JLRoper/agent-worktree-gui/commit/fa7751f0958952e826f94ee32f50d22e4aae9c1d))

### Other

- Row 966: one split-sheet count, no stale totals, and the queue list's three dead rules (#1141) ([`7f5e436`](https://github.com/JLRoper/agent-worktree-gui/commit/7f5e436db445fa5c6fa7837f20969886b45ca9eb))

## v2.6.0 — 2026-12-04 · 3 commits

[`784fef3`](https://github.com/JLRoper/agent-worktree-gui/commit/784fef3c81b8f98c7926ec7a52259b3323d1c96f) · [compare v2.5.5...v2.6.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.5...v2.6.0)

### Docs & tests

- docs: the fixture clock report names the version its landing carries ([`f3e5071`](https://github.com/JLRoper/agent-worktree-gui/commit/f3e50712afb479501cc71a47704ed34a381b2c49))

### Other

- clarify: a settled card answers from the popup as a reply on its thread ([`568bf29`](https://github.com/JLRoper/agent-worktree-gui/commit/568bf299634e2f1752ba74bb2d8d42ec4f776499))
- chore: 2.6.0 - the version this landing carries ([`784fef3`](https://github.com/JLRoper/agent-worktree-gui/commit/784fef3c81b8f98c7926ec7a52259b3323d1c96f))

## v2.5.5 — 2026-12-04 · 4 commits

[`9f0ebf2`](https://github.com/JLRoper/agent-worktree-gui/commit/9f0ebf250228616df67ffff891b658d114377aaa) · [compare v2.5.4...v2.5.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.4...v2.5.5)

### Docs & tests

- docs: render the changelog - 965 releases ([`da36849`](https://github.com/JLRoper/agent-worktree-gui/commit/da368494e1f7932dafeb67b4aeda543ebd17fa3b))
- test(harness): freeze the board clock in the two own-boot gates that read it ([`2acbb6a`](https://github.com/JLRoper/agent-worktree-gui/commit/2acbb6a22438d5de43ff1013fbcf0847b953aa38))

### Other

- wip(harness): one fixture clock for the board seeds ([`a3cc49e`](https://github.com/JLRoper/agent-worktree-gui/commit/a3cc49e5ff8245b23f14b564e2fac573d316e668))
- chore: 2.5.5 - the version this landing carries ([`9f0ebf2`](https://github.com/JLRoper/agent-worktree-gui/commit/9f0ebf250228616df67ffff891b658d114377aaa))

## v2.5.4 — 2026-12-04 · 4 commits

[`c85875d`](https://github.com/JLRoper/agent-worktree-gui/commit/c85875d2b56364bbb1b087abe2debb2225d9fbe8) · [compare v2.5.3...v2.5.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.3...v2.5.4)

### Fixed

- fix(test): the scroll stamp is the line the box took, not the number it was asked for ([`607b2c4`](https://github.com/JLRoper/agent-worktree-gui/commit/607b2c40cd1f040062c382d155935acac3ca0723))

### Docs & tests

- docs: render the changelog - 964 releases ([`af44a1d`](https://github.com/JLRoper/agent-worktree-gui/commit/af44a1d9f736aa287c320de7447dbb9edba2746d))
- docs(reports): the retired pixel half's last record stays, and says so in its own header ([`69c6326`](https://github.com/JLRoper/agent-worktree-gui/commit/69c6326cba839b558af340ede1a2a2232ea9da91))

### Other

- chore: 2.5.4 - the version this landing carries ([`c85875d`](https://github.com/JLRoper/agent-worktree-gui/commit/c85875d2b56364bbb1b087abe2debb2225d9fbe8))

## v2.5.3 — 2026-12-04 · 3 commits

[`709bfca`](https://github.com/JLRoper/agent-worktree-gui/commit/709bfcafc5494cc517497fe472240cd5aa22cd6d) · [compare v2.5.2...v2.5.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.2...v2.5.3)

### Docs & tests

- docs: render the changelog - 963 releases ([`5829d54`](https://github.com/JLRoper/agent-worktree-gui/commit/5829d54f54f9b89ff7e656a5df532fcc5ede475e))
- test(css): retire the pixel half by name, and read the browser's applied rule stream ([`a298e24`](https://github.com/JLRoper/agent-worktree-gui/commit/a298e247e63b45f4165f8f90398761b21aa0d94b))

### Other

- chore: 2.5.3 - the version this landing carries ([`709bfca`](https://github.com/JLRoper/agent-worktree-gui/commit/709bfcafc5494cc517497fe472240cd5aa22cd6d))

## v2.5.2 — 2026-12-04 · 3 commits

[`5068952`](https://github.com/JLRoper/agent-worktree-gui/commit/506895284860235119d5e26dce9143745554c00c) · [compare v2.5.1...v2.5.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.1...v2.5.2)

### Docs & tests

- docs: render the changelog - 962 releases ([`68aba4c`](https://github.com/JLRoper/agent-worktree-gui/commit/68aba4c0f34f55e97f2d645cf3ad92ebaf327942))
- test(css): the origin half's 21 removals and nine edits, each with its landing ([`2e6954c`](https://github.com/JLRoper/agent-worktree-gui/commit/2e6954ce5d2f6fdc9701295bf761c45a271538f8))

### Other

- chore: 2.5.2 - the version this landing carries ([`5068952`](https://github.com/JLRoper/agent-worktree-gui/commit/506895284860235119d5e26dce9143745554c00c))

## v2.5.1 — 2026-12-04 · 4 commits

[`30e0ef0`](https://github.com/JLRoper/agent-worktree-gui/commit/30e0ef046534e88e546515aa911f3bc61fb712c9) · [compare v2.5.0...v2.5.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.5.0...v2.5.1)

### Fixed

- fix(tests): the cut-receipt fixture carries the live run the cut lane reads ([`9cbb4dc`](https://github.com/JLRoper/agent-worktree-gui/commit/9cbb4dc7bdda6061c5728707e29f67a1893c2d5f))

### Docs & tests

- docs: render the changelog - 961 releases ([`19f2a5d`](https://github.com/JLRoper/agent-worktree-gui/commit/19f2a5de2f1e5f5cd60ed133b85d7e169d97c9f4))

### Other

- chore(css): re-pin the rule multiset for the clarify cards and the popup's choices ([`733f018`](https://github.com/JLRoper/agent-worktree-gui/commit/733f0182640de462a7cf56624f5d0e0b2ceca945))
- chore: 2.5.1 - the version this landing carries ([`30e0ef0`](https://github.com/JLRoper/agent-worktree-gui/commit/30e0ef046534e88e546515aa911f3bc61fb712c9))

## v2.5.0 — 2026-12-04 · 3 commits

[`e7ee7f9`](https://github.com/JLRoper/agent-worktree-gui/commit/e7ee7f9796b3d2cead823cf424a9dd772dc80fec) · [compare v2.4.1...v2.5.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.4.1...v2.5.0)

### Docs & tests

- docs: render the changelog - 960 releases ([`4be2ee6`](https://github.com/JLRoper/agent-worktree-gui/commit/4be2ee6eb5b91722c4e24ebcb0a1ca4295ff79b1))

### Other

- Let a late clarify answer resume the asking turn's context ([`06d12da`](https://github.com/JLRoper/agent-worktree-gui/commit/06d12da23d4aff1d6a520c37d337cd1d90d4c2b3))
- chore: 2.5.0 - the version this landing carries ([`e7ee7f9`](https://github.com/JLRoper/agent-worktree-gui/commit/e7ee7f9796b3d2cead823cf424a9dd772dc80fec))

## v2.4.1 — 2026-12-04 · 2 commits

[`4dd5281`](https://github.com/JLRoper/agent-worktree-gui/commit/4dd5281a8009a670b5977aeebbc2c380182a4810) · [compare v2.4.0...v2.4.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.4.0...v2.4.1)

### Fixed

- fix(tests): the four inherited reds - two stale expectations, one load flake and a refused cut (#1133) ([`4dd5281`](https://github.com/JLRoper/agent-worktree-gui/commit/4dd5281a8009a670b5977aeebbc2c380182a4810))

### Docs & tests

- docs: render the changelog - 959 releases ([`d0b792a`](https://github.com/JLRoper/agent-worktree-gui/commit/d0b792a629b7a5f900dfa18e2875e9c1a25c915b))

## v2.4.0 — 2026-12-04 · 2 commits

[`0b34090`](https://github.com/JLRoper/agent-worktree-gui/commit/0b340900500bd44158af9070998fda18359d6091) · [compare v2.3.2...v2.4.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.3.2...v2.4.0)

### Added

- feat(clarify): the popup answers a card through the one answer route (#1132) ([`0b34090`](https://github.com/JLRoper/agent-worktree-gui/commit/0b340900500bd44158af9070998fda18359d6091))

### Docs & tests

- docs: render the changelog - 958 releases ([`6ea20f9`](https://github.com/JLRoper/agent-worktree-gui/commit/6ea20f926577267d300c68956687f65bd789db96))

## v2.3.2 — 2026-12-04 · 2 commits

[`0ef9d1d`](https://github.com/JLRoper/agent-worktree-gui/commit/0ef9d1d6b7d104cb89354233ee1080c6d77e2dba) · [compare v2.3.1...v2.3.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.3.1...v2.3.2)

### Added

- feat(queue): a row records every tree it passed through (#1131) ([`0ef9d1d`](https://github.com/JLRoper/agent-worktree-gui/commit/0ef9d1d6b7d104cb89354233ee1080c6d77e2dba))

### Docs & tests

- docs: render the changelog - 957 releases ([`83b9d10`](https://github.com/JLRoper/agent-worktree-gui/commit/83b9d10ef8c34af90d56f196444ec986f8973b68))

## v2.3.1 — 2026-12-04 · 2 commits

[`879e33c`](https://github.com/JLRoper/agent-worktree-gui/commit/879e33c723c51a3d0f7e040adcb9c4920d616deb) · [compare v2.3.0...v2.3.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.3.0...v2.3.1)

### Fixed

- fix(spawn): the spawn check reads git status, not just the commit count (#952) (#1130) ([`879e33c`](https://github.com/JLRoper/agent-worktree-gui/commit/879e33c723c51a3d0f7e040adcb9c4920d616deb))

### Docs & tests

- docs: render the changelog - 956 releases ([`3982676`](https://github.com/JLRoper/agent-worktree-gui/commit/398267619604202f5f4eeb91a1d956cc8e331ccc))

## v2.3.0 — 2026-12-04 · 2 commits

[`ec7a8a4`](https://github.com/JLRoper/agent-worktree-gui/commit/ec7a8a479ef866816bbf4aa9e6166154b4cfce8e) · [compare v2.2.1...v2.3.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.2.1...v2.3.0)

### Added

- feat(settings): the live-tree caps are Settings numbers, defaulting to four and three ([`ec7a8a4`](https://github.com/JLRoper/agent-worktree-gui/commit/ec7a8a479ef866816bbf4aa9e6166154b4cfce8e))

### Docs & tests

- docs: render the changelog - 955 releases ([`9c8cf2c`](https://github.com/JLRoper/agent-worktree-gui/commit/9c8cf2c6cca5acbfad6da25a7696794467897ec4))

## v2.2.1 — 2026-12-04 · 5 commits

[`7282baf`](https://github.com/JLRoper/agent-worktree-gui/commit/7282bafa018e3d2752d2f4e098019c6e88639fff) · [compare v2.2.0...v2.2.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.2.0...v2.2.1)

### Docs & tests

- docs: render the changelog - 954 releases ([`23ad9bd`](https://github.com/JLRoper/agent-worktree-gui/commit/23ad9bdf4b5219e3d08b1d2e4e0c8bf41bc0639c))
- test(clarify): a live gate for the listed-but-undrawn card, red on the base build ([`63a2e24`](https://github.com/JLRoper/agent-worktree-gui/commit/63a2e241243f9a0363d846800f62ebbe82c4e3d1))
- docs(reports): the listed-but-undrawn clarify card, its reproduction and the gate ([`313ab39`](https://github.com/JLRoper/agent-worktree-gui/commit/313ab3953a65128656e73dd4baa107d17dcb9859))

### Other

- clarify: draw every card the store holds, so a listed card is answerable ([`ad3e408`](https://github.com/JLRoper/agent-worktree-gui/commit/ad3e4085be22db6dbfaf10526365798cc3273f65))
- chore: 2.2.1 - the version this landing carries ([`7282baf`](https://github.com/JLRoper/agent-worktree-gui/commit/7282bafa018e3d2752d2f4e098019c6e88639fff))

## v2.2.0 — 2026-12-04 · 3 commits

[`a3f568e`](https://github.com/JLRoper/agent-worktree-gui/commit/a3f568e068415259f02dfbf87b2c2439268c16ba) · [compare v2.1.6...v2.2.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.1.6...v2.2.0)

### Added

- feat(spawn): reuse a row's tree as a preference, and keep the phrase a key ([`fee9bfb`](https://github.com/JLRoper/agent-worktree-gui/commit/fee9bfb0f07cea5bfb96db5f7def4e9fd34291c1))

### Docs & tests

- docs: render the changelog - 953 releases ([`25be36d`](https://github.com/JLRoper/agent-worktree-gui/commit/25be36dd78e7f5a14781e3292d04b918e6f4dfcc))

### Other

- chore: 2.2.0 - the version this landing carries ([`a3f568e`](https://github.com/JLRoper/agent-worktree-gui/commit/a3f568e068415259f02dfbf87b2c2439268c16ba))

## v2.1.6 — 2026-12-04 · 3 commits

[`dce69fc`](https://github.com/JLRoper/agent-worktree-gui/commit/dce69fc0c0a6fc100ba723e723318f658da74ae9) · [compare v2.1.5...v2.1.6](https://github.com/JLRoper/agent-worktree-gui/compare/v2.1.5...v2.1.6)

### Fixed

- fix(waves): the manifest draws as cards below a 980px pane (row 929) ([`f1e4079`](https://github.com/JLRoper/agent-worktree-gui/commit/f1e40797dd3a00499a3c94a6933fb63baf10950a))

### Docs & tests

- docs: render the changelog - 952 releases ([`5316677`](https://github.com/JLRoper/agent-worktree-gui/commit/5316677f2545c99f3b24b503fc9a6ad1df6e1537))

### Other

- chore: 2.1.6 - the version this landing carries ([`dce69fc`](https://github.com/JLRoper/agent-worktree-gui/commit/dce69fc0c0a6fc100ba723e723318f658da74ae9))

## v2.1.5 — 2026-12-04 · 3 commits

[`3ee702e`](https://github.com/JLRoper/agent-worktree-gui/commit/3ee702e1040b566c29e1490a9c292e7225d20c4a) · [compare v2.1.3...v2.1.5](https://github.com/JLRoper/agent-worktree-gui/compare/v2.1.3...v2.1.5)

### Fixed

- fix(spawn): the row check reads the cut's own row stamp and a SPAWN line in a prompt (#926) ([`eb18b10`](https://github.com/JLRoper/agent-worktree-gui/commit/eb18b10a729db1201dcace6d090f8fee2859f3fb))

### Docs & tests

- docs: render the changelog - 951 releases ([`b13c115`](https://github.com/JLRoper/agent-worktree-gui/commit/b13c1152ef24281a4c1592859b3b614dd5f6892c))

### Other

- chore: 2.1.5 - the version this landing carries ([`3ee702e`](https://github.com/JLRoper/agent-worktree-gui/commit/3ee702e1040b566c29e1490a9c292e7225d20c4a))

## v2.1.3 — 2026-12-04 · 6 commits

[`bf0ad84`](https://github.com/JLRoper/agent-worktree-gui/commit/bf0ad8468d78c2c7c5b45a074e205f1ead82188a) · [compare v2.1.2...v2.1.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.1.2...v2.1.3)

### Performance

- perf(assistant): contain the pane's transcript cards, and gate it ([`6ac087e`](https://github.com/JLRoper/agent-worktree-gui/commit/6ac087e01f31f03a9747c143b01cd59314b684a6))

### Docs & tests

- docs: render the changelog - 950 releases ([`715f167`](https://github.com/JLRoper/agent-worktree-gui/commit/715f16746d8b7c901f440cc8f967e47dfb4b73cd))
- docs(reports): the pane's containment, measured against 2.0.1 (row 946) ([`0135b35`](https://github.com/JLRoper/agent-worktree-gui/commit/0135b35d1df2a14d086fabea0bc45361bb617e3a))
- test(pane): land the gate on a chat pane before waiting for its composer ([`c1b2c5c`](https://github.com/JLRoper/agent-worktree-gui/commit/c1b2c5c5275a29bb1fe5e5c0d934839d5f78919f))

### Other

- chore(allow): the pane-containment records keep the checkout they were measured in ([`421e53e`](https://github.com/JLRoper/agent-worktree-gui/commit/421e53e01fbb8b32010e3b2d36292063b3a1a60d))
- chore: 2.1.3 - the version this landing carries ([`bf0ad84`](https://github.com/JLRoper/agent-worktree-gui/commit/bf0ad8468d78c2c7c5b45a074e205f1ead82188a))

## v2.1.2 — 2026-12-04 · 3 commits

[`db88119`](https://github.com/JLRoper/agent-worktree-gui/commit/db88119c28ab2239a4efa8c875200729c532ef2a) · [compare v2.1.0...v2.1.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.1.0...v2.1.2)

### Fixed

- fix(console): an assistant console's own send folds and pages like a worker's ([`91a9d86`](https://github.com/JLRoper/agent-worktree-gui/commit/91a9d86a3492a2ce5126ef486182b68f440e8b7f))

### Docs & tests

- test(turns): the own-send landing and the automated turn, driven in a real browser (row 939) ([`a253850`](https://github.com/JLRoper/agent-worktree-gui/commit/a2538501bd1a3311f95f09b2d41d970e8e6f61fd))

### Other

- chore: 2.1.2 - the version this landing carries ([`db88119`](https://github.com/JLRoper/agent-worktree-gui/commit/db88119c28ab2239a4efa8c875200729c532ef2a))

## v2.1.0 — 2026-12-04 · 3 commits

[`391c896`](https://github.com/JLRoper/agent-worktree-gui/commit/391c896bab5c6a7c64a03f64c745bb4dadd65126) · [compare v2.0.4...v2.1.0](https://github.com/JLRoper/agent-worktree-gui/compare/v2.0.4...v2.1.0)

### Added

- feat(panel hygiene): a dead turnover entry and a dead queue binding are cleared on the scan (#1122) ([`391c896`](https://github.com/JLRoper/agent-worktree-gui/commit/391c896bab5c6a7c64a03f64c745bb4dadd65126))

### Docs & tests

- docs(reports): the wave fold's blocks and heights, measured at one and three lanes ([`d74e808`](https://github.com/JLRoper/agent-worktree-gui/commit/d74e80874285a08628718bfedad002cbd781424e))
- docs: render the changelog - 948 releases ([`f908186`](https://github.com/JLRoper/agent-worktree-gui/commit/f9081860c5d1ce4387228da3b274ecbf6a4531ff))

## v2.0.4 — 2026-12-04 · 4 commits

[`fe0eb1c`](https://github.com/JLRoper/agent-worktree-gui/commit/fe0eb1cf10be9674a7f362c28fcebb4c207465bf) · [compare v2.0.3...v2.0.4](https://github.com/JLRoper/agent-worktree-gui/compare/v2.0.3...v2.0.4)

### Fixed

- fix(waves): a folded wave is its head and its information line, at every lane count ([`a88b082`](https://github.com/JLRoper/agent-worktree-gui/commit/a88b08274e7274a264c204b44943fac89b950a98))

### Docs & tests

- docs: render the changelog - 947 releases ([`afc9914`](https://github.com/JLRoper/agent-worktree-gui/commit/afc99148df6ae01cd5d55f9ae142b551a607389b))
- docs(waves): the fold rule written down, and what a minimised wave is ([`ef76567`](https://github.com/JLRoper/agent-worktree-gui/commit/ef765674f9a8adcc49cec83d1d4f38bfb6ada821))

### Other

- chore: 2.0.4 - the version this landing carries ([`fe0eb1c`](https://github.com/JLRoper/agent-worktree-gui/commit/fe0eb1cf10be9674a7f362c28fcebb4c207465bf))

## v2.0.3 — 2026-12-04 · 3 commits

[`954eef0`](https://github.com/JLRoper/agent-worktree-gui/commit/954eef0be8b174aea4a753a369d485e3e41c56ed) · [compare v2.0.2...v2.0.3](https://github.com/JLRoper/agent-worktree-gui/compare/v2.0.2...v2.0.3)

### Docs & tests

- docs: render the changelog - 946 releases ([`a96616f`](https://github.com/JLRoper/agent-worktree-gui/commit/a96616ff27c08a8e48c8189e0d2825ee023651f6))
- docs(queue): the initiative chip is a task chip, and the docs name the three nouns ([`a0d4e50`](https://github.com/JLRoper/agent-worktree-gui/commit/a0d4e5089b58d1369e2ed52c1ea40506b8f294a6))

### Other

- chore: 2.0.3 - the version this landing carries ([`954eef0`](https://github.com/JLRoper/agent-worktree-gui/commit/954eef0be8b174aea4a753a369d485e3e41c56ed))

## v2.0.2 — 2026-12-04 · 5 commits

[`30d1577`](https://github.com/JLRoper/agent-worktree-gui/commit/30d1577a8edf1c18c0cfe813d007460c0e85a2bc) · [compare v2.0.1...v2.0.2](https://github.com/JLRoper/agent-worktree-gui/compare/v2.0.1...v2.0.2)

### Docs & tests

- docs(reports): name 2.0.1 in the receipts and the page ([`5e69596`](https://github.com/JLRoper/agent-worktree-gui/commit/5e695968a5878d8f227718ae6918f4c02dfd3eac))
- test(waves): the ledger names its shots relatively, so the page is openable anywhere ([`5458fe4`](https://github.com/JLRoper/agent-worktree-gui/commit/5458fe46846d69de79e1841d7b9dba23e90a1054))
- docs: render the changelog - 945 releases ([`0b3483d`](https://github.com/JLRoper/agent-worktree-gui/commit/0b3483d7456e5e0588c7a50018b225a2b430137e))
- test(dock): the pin guard reads the rail's scope, not a bare class ([`f5eaf72`](https://github.com/JLRoper/agent-worktree-gui/commit/f5eaf72f46551a8377273923e53f98240135d081))

### Other

- chore: 2.0.2 - the version this landing carries ([`30d1577`](https://github.com/JLRoper/agent-worktree-gui/commit/30d1577a8edf1c18c0cfe813d007460c0e85a2bc))

## v2.0.1 — 2026-12-04 · 7 commits

[`63158f9`](https://github.com/JLRoper/agent-worktree-gui/commit/63158f9d8fad1155b9034b8ce9989dce8a17f20f) · [compare v2.0.0...v2.0.1](https://github.com/JLRoper/agent-worktree-gui/compare/v2.0.0...v2.0.1)

### Docs & tests

- docs(reports): name the rebased after commit ([`2b5479e`](https://github.com/JLRoper/agent-worktree-gui/commit/2b5479e50345c075abe6c68bf141445df6bc8a5f))
- docs: render the changelog - 944 releases ([`e134c7c`](https://github.com/JLRoper/agent-worktree-gui/commit/e134c7c10e66d7ca503f2d35da9e8773d54c4bde))
- docs(reports): the wave card's head line, measured before and after (row 930) ([`af83ab0`](https://github.com/JLRoper/agent-worktree-gui/commit/af83ab04bbd604cc96dd6a9f6d8f0bb29a13c450))

### Other

- wip(waves): the four presses ride the title line, every chip on the information line (row 930) ([`d96848a`](https://github.com/JLRoper/agent-worktree-gui/commit/d96848ac267526fc47763cee80b5a93213ddec86))
- chore(css): the pin and the origin half's receipts for the wave head move ([`e2ef07f`](https://github.com/JLRoper/agent-worktree-gui/commit/e2ef07f1939aa01a05bc92e05850bad95358c8c4))
- chore(css): name the landing's own version in the origin half's receipts ([`230b1e3`](https://github.com/JLRoper/agent-worktree-gui/commit/230b1e3086b070b0ed14323c0ef74fdfd8518470))
- chore: 2.0.1 - the version this landing carries ([`63158f9`](https://github.com/JLRoper/agent-worktree-gui/commit/63158f9d8fad1155b9034b8ce9989dce8a17f20f))

## v2.0.0 — 2026-12-04 · 5 commits

[`916df67`](https://github.com/JLRoper/agent-worktree-gui/commit/916df67a2877cd7cabaa36af0246f866586a7166) · [compare v1.233.1...v2.0.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.233.1...v2.0.0)

### Fixed

- fix(console): a keystroke does the minimum, and Ctrl+Enter adds a line on the first press ([`5dc9b3d`](https://github.com/JLRoper/agent-worktree-gui/commit/5dc9b3d911544a6f461577e89f25cd9b4a36db1b))

### Performance

- perf(console): one reflow per frame, never two, and no page scroll for a float composer ([`b18d7d6`](https://github.com/JLRoper/agent-worktree-gui/commit/b18d7d6024eed5a3b6c27ece948c8a6db52a78ce))

### Docs & tests

- docs: render the changelog - 943 releases ([`5027b0f`](https://github.com/JLRoper/agent-worktree-gui/commit/5027b0f62e835832fcc0496fb7a40ea2c48dac86))
- docs(reports): the console input path, before and after, with the profile attached ([`71766aa`](https://github.com/JLRoper/agent-worktree-gui/commit/71766aad7b907f6396861117850fc389aa4ecf06))

### Other

- chore: 2.0.0 - the version this landing carries ([`916df67`](https://github.com/JLRoper/agent-worktree-gui/commit/916df67a2877cd7cabaa36af0246f866586a7166))

## v1.233.1 — 2026-12-04 · 3 commits

[`d3e4e1b`](https://github.com/JLRoper/agent-worktree-gui/commit/d3e4e1b2a8e206699f846011ad4963f1128a175d) · [compare v1.233.0...v1.233.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.233.0...v1.233.1)

### Fixed

- fix(initiatives): the edit form opens under the Edit button, above Waves ([`64b11ef`](https://github.com/JLRoper/agent-worktree-gui/commit/64b11efd47fdf962e9c80fd33425b0f418c7286c))

### Docs & tests

- docs: render the changelog - 942 releases ([`d63a8c9`](https://github.com/JLRoper/agent-worktree-gui/commit/d63a8c92f77177821877beb571db029598ae07d1))

### Other

- chore: 1.233.1 - the version this landing carries ([`d3e4e1b`](https://github.com/JLRoper/agent-worktree-gui/commit/d3e4e1b2a8e206699f846011ad4963f1128a175d))

## v1.233.0 — 2026-12-04 · 2 commits

[`cc9ce18`](https://github.com/JLRoper/agent-worktree-gui/commit/cc9ce18024cf7a8b9273940054c0dbf1e4f1bb7b) · [compare v1.232.0...v1.233.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.232.0...v1.233.0)

### Added

- feat(spawn): a SPAWN line can be dry-run before it is written, and the token order is the parser's own (#1114) ([`cc9ce18`](https://github.com/JLRoper/agent-worktree-gui/commit/cc9ce18024cf7a8b9273940054c0dbf1e4f1bb7b))

### Docs & tests

- docs: render the changelog - 941 releases ([`124f280`](https://github.com/JLRoper/agent-worktree-gui/commit/124f280d7815c7d4f8af3563151d449ed02b5e08))

## v1.232.0 — 2026-12-04 · 4 commits

[`8cca02e`](https://github.com/JLRoper/agent-worktree-gui/commit/8cca02ef2fe7c377f64082e025027e50b9ceb96b) · [compare v1.230.0...v1.232.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.230.0...v1.232.0)

### Added

- feat(queue): resolve a turn's initiatives from the store ([`3af9f1b`](https://github.com/JLRoper/agent-worktree-gui/commit/3af9f1b812a41c015be0755dc903832e3474eb97))
- feat(queue): an initiative chip on every turn row, beside the pipeline chip ([`45f6f88`](https://github.com/JLRoper/agent-worktree-gui/commit/45f6f88d12ad76e8254f9a1c9ba32f4a149b1a66))

### Docs & tests

- docs: render the changelog - 940 releases ([`fe197f6`](https://github.com/JLRoper/agent-worktree-gui/commit/fe197f62ab3f5bf5f790d47c309bbe73d3838371))

### Other

- chore: 1.232.0 - the version this landing carries ([`8cca02e`](https://github.com/JLRoper/agent-worktree-gui/commit/8cca02ef2fe7c377f64082e025027e50b9ceb96b))

## v1.230.0 — 2026-12-04 · 5 commits

[`f8eac74`](https://github.com/JLRoper/agent-worktree-gui/commit/f8eac74a7e203c51e9327d8bd76b332730b47d5c) · [compare v1.229.4...v1.230.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.229.4...v1.230.0)

### Added

- feat(console): the reader's own send pages, folds and tails; an automated turn moves nothing ([`f5184db`](https://github.com/JLRoper/agent-worktree-gui/commit/f5184dbf4f870eda78c7822bf887d592f78d7332))

### Fixed

- fix(console): a rebuilt card carries its unchanged rows, and a scroll write that cannot move the box is not made ([`99a1386`](https://github.com/JLRoper/agent-worktree-gui/commit/99a1386638198fc61d4036ac8962c789dae8d9ea))

### Docs & tests

- docs: render the changelog - 939 releases ([`abf5fb5`](https://github.com/JLRoper/agent-worktree-gui/commit/abf5fb51e0807544292fc6e2cbd3a7f5c92d80aa))
- test(console): the own-send page gate measures the jitter it used to only describe ([`d69a706`](https://github.com/JLRoper/agent-worktree-gui/commit/d69a706bc11b33189736565a684a19b96e87cc4c))

### Other

- chore: 1.230.0 - the version this landing carries ([`f8eac74`](https://github.com/JLRoper/agent-worktree-gui/commit/f8eac74a7e203c51e9327d8bd76b332730b47d5c))

## v1.229.4 — 2026-12-03 · 4 commits

[`7a8ae53`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8ae53f0e2c7db4d359e5304b2e6766c9e6c28c) · [compare v1.229.3...v1.229.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.229.3...v1.229.4)

### Fixed

- fix(cleanup): rule 5 protects a turnover branch only while it is still a container ([`d28037d`](https://github.com/JLRoper/agent-worktree-gui/commit/d28037d088099afad586f7e54c8102dc755b07d0))
- fix(cleanup): the plan, the page and the popup name a dead turnover container ([`8092984`](https://github.com/JLRoper/agent-worktree-gui/commit/8092984f626bf18808360a9a5788be6aec00b623))

### Docs & tests

- docs: render the changelog - 938 releases ([`18721ce`](https://github.com/JLRoper/agent-worktree-gui/commit/18721ce2847e07041c46f6b74490e7da25b15725))

### Other

- chore: 1.229.4 - the version this landing carries ([`7a8ae53`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8ae53f0e2c7db4d359e5304b2e6766c9e6c28c))

## v1.229.3 — 2026-12-04 · 2 commits

[`6400e02`](https://github.com/JLRoper/agent-worktree-gui/commit/6400e020d88e5199222884626d58bf86430599e8) · [compare v1.229.1...v1.229.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.229.1...v1.229.3)

### Docs & tests

- docs: render the changelog - 937 releases ([`34f8fb8`](https://github.com/JLRoper/agent-worktree-gui/commit/34f8fb88589514665b765ea7a200d14844e2b8f5))

### Other

- Watchdog alerts announce on the owner's page, #1 only as the fallback (#1112) ([`6400e02`](https://github.com/JLRoper/agent-worktree-gui/commit/6400e020d88e5199222884626d58bf86430599e8))

## v1.229.1 — 2026-12-03 · 5 commits

[`58e9ba0`](https://github.com/JLRoper/agent-worktree-gui/commit/58e9ba03f2754cb61ed516bad02192b44c3dfe3b) · [compare v1.229.0...v1.229.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.229.0...v1.229.1)

### Added

- feat(waves): the wave's four actions as icons on its head line, and the lanes sentence on one line ([`95b2cc0`](https://github.com/JLRoper/agent-worktree-gui/commit/95b2cc06b81a72d1332f10569222388ff3110f4d))

### Docs & tests

- docs: the report names its scratch clone relatively, so no reader gets a path on this machine ([`9396ca0`](https://github.com/JLRoper/agent-worktree-gui/commit/9396ca0c3259ba45c9cbcd1f505d200e18b61f4e))
- docs: render the changelog - 936 releases ([`1eeef70`](https://github.com/JLRoper/agent-worktree-gui/commit/1eeef707d5cdbc1435110e8682d2cf78b8ad2e41))

### Other

- chore: 1.229.0 pins the CSS rule multiset and renders the changelog - 936 releases ([`61f0b6b`](https://github.com/JLRoper/agent-worktree-gui/commit/61f0b6be7e8e1a47374731b732f4a98d2c80788d))
- chore: 1.229.1 - the version this landing carries ([`58e9ba0`](https://github.com/JLRoper/agent-worktree-gui/commit/58e9ba03f2754cb61ed516bad02192b44c3dfe3b))

## v1.229.0 — 2026-12-03 · 3 commits

[`d52ef9e`](https://github.com/JLRoper/agent-worktree-gui/commit/d52ef9e3b6813bf5f50f6a2671a7e60b55f6fcb8) · [compare v1.228.2...v1.229.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.228.2...v1.229.0)

### Fixed

- fix(cleanup): a failed apply answers with its row, its step and git's words, and always writes its page ([`58df937`](https://github.com/JLRoper/agent-worktree-gui/commit/58df93769522c824ccb987a26d1c70e8e9a0042d))

### Docs & tests

- docs: render the changelog - 935 releases ([`761ed84`](https://github.com/JLRoper/agent-worktree-gui/commit/761ed840fa0c68b93f842b468050cb52dbce1bc3))

### Other

- chore: 1.229.0 - the version this landing carries ([`d52ef9e`](https://github.com/JLRoper/agent-worktree-gui/commit/d52ef9e3b6813bf5f50f6a2671a7e60b55f6fcb8))

## v1.228.2 — 2026-12-03 · 4 commits

[`dc3e2e3`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3e2e342952eaff0ea77885fa830e0dd37231fe) · [compare v1.228.1...v1.228.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.228.1...v1.228.2)

### Added

- feat(waves): the fold's default state, computed on every read ([`607a112`](https://github.com/JLRoper/agent-worktree-gui/commit/607a112e0e50b95d1583aa5397a6183b9b08d26f))
- feat(waves): a wave folds to its own header line, by the read's default ([`d577748`](https://github.com/JLRoper/agent-worktree-gui/commit/d577748e9e777767d4de9552f39b2e77e3ffbb1c))

### Docs & tests

- docs: render the changelog - 934 releases ([`e8c51ce`](https://github.com/JLRoper/agent-worktree-gui/commit/e8c51ce0084120a61409dc024d0b9a05e77e6263))

### Other

- chore: 1.228.2 - the version this landing carries ([`dc3e2e3`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3e2e342952eaff0ea77885fa830e0dd37231fe))

## v1.228.1 — 2026-12-03 · 4 commits

[`2009c4d`](https://github.com/JLRoper/agent-worktree-gui/commit/2009c4d32da01c630e528a345a35631d4e3f9887) · [compare v1.228.0...v1.228.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.228.0...v1.228.1)

### Fixed

- fix(land): land-pr --check reads a finished landing as done, not as work still owed ([`f10dff2`](https://github.com/JLRoper/agent-worktree-gui/commit/f10dff25922a4d4b91fcde443a4fff7d3b917114))
- fix(land): a post-merge step that throws reports one sentence, not a stack ([`aef3a8d`](https://github.com/JLRoper/agent-worktree-gui/commit/aef3a8dfe4aace0fe0e983208d18f42845171d95))

### Docs & tests

- docs: render the changelog - 933 releases ([`2078be5`](https://github.com/JLRoper/agent-worktree-gui/commit/2078be5f2fdab0d82bfccca9e8bc7fe75b7356f4))

### Other

- chore: 1.228.1 - the version this landing carries ([`2009c4d`](https://github.com/JLRoper/agent-worktree-gui/commit/2009c4d32da01c630e528a345a35631d4e3f9887))

## v1.228.0 — 2026-12-03 · 6 commits

[`0ffc168`](https://github.com/JLRoper/agent-worktree-gui/commit/0ffc168b6d498a90a8a43479fde92d8950c32775) · [compare v1.227.0...v1.228.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.227.0...v1.228.0)

### Docs & tests

- docs: render the changelog - 932 releases ([`a0c5593`](https://github.com/JLRoper/agent-worktree-gui/commit/a0c559332076ed10dea3bc17bb087c5250537775))

### Other

- Give every search box one parser where a space means AND ([`593e52a`](https://github.com/JLRoper/agent-worktree-gui/commit/593e52a1fb523f4eef66f5f8841271acdffcf17f))
- Let the Initiatives boxes read the one AND parser ([`8f8599a`](https://github.com/JLRoper/agent-worktree-gui/commit/8f8599ad63fbd3dd75f97600f020d971c6892fde))
- Move the assistant turn search onto the board's one matcher ([`0d32942`](https://github.com/JLRoper/agent-worktree-gui/commit/0d32942855c48b275f87fbb1602b5e6105e2fb80))
- State the AND rule in the Links box instead of a wildcard ([`883c19b`](https://github.com/JLRoper/agent-worktree-gui/commit/883c19b9a7e2fa4c3c9b4cc19e22f292fcd0eda8))
- chore: 1.228.0 - the version this landing carries ([`0ffc168`](https://github.com/JLRoper/agent-worktree-gui/commit/0ffc168b6d498a90a8a43479fde92d8950c32775))

## v1.227.0 — 2026-12-03 · 3 commits

[`bafcead`](https://github.com/JLRoper/agent-worktree-gui/commit/bafcead722e652f0c480c982a14383aaeb3e1bca) · [compare v1.226.0...v1.227.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.226.0...v1.227.0)

### Added

- feat(queue): a row names its own run budget (row 915) ([`594799a`](https://github.com/JLRoper/agent-worktree-gui/commit/594799aca8cd3ed9c16ac38a698c3a8d14db38ba))

### Docs & tests

- docs: render the changelog - 931 releases ([`2453b99`](https://github.com/JLRoper/agent-worktree-gui/commit/2453b99f543f218719d1cf53fc6752fa472af0f0))

### Other

- chore: 1.227.0 - the version this landing carries ([`bafcead`](https://github.com/JLRoper/agent-worktree-gui/commit/bafcead722e652f0c480c982a14383aaeb3e1bca))

## v1.226.0 — 2026-12-03 · 2 commits

[`e899085`](https://github.com/JLRoper/agent-worktree-gui/commit/e89908549a25d6ed548e84fa6023968fe5140f09) · [compare v1.225.1...v1.226.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.225.1...v1.226.0)

### Fixed

- fix(approvals): one card per request, a press that retires it, and an orphan that offers only a dismiss (1.226.0) (#1104) ([`e899085`](https://github.com/JLRoper/agent-worktree-gui/commit/e89908549a25d6ed548e84fa6023968fe5140f09))

### Docs & tests

- docs: render the changelog - 930 releases ([`16b5ab0`](https://github.com/JLRoper/agent-worktree-gui/commit/16b5ab0fc0c2627bfd3af8954a9ea0b3b3b8e8f2))

## v1.225.1 — 2026-12-03 · 2 commits

[`0157500`](https://github.com/JLRoper/agent-worktree-gui/commit/0157500a4725ce589340abb1e74d67a593610e23) · [compare v1.225.0...v1.225.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.225.0...v1.225.1)

### Fixed

- fix(console): a reasoning row keeps its thought and its cut while a turn streams ([`0157500`](https://github.com/JLRoper/agent-worktree-gui/commit/0157500a4725ce589340abb1e74d67a593610e23))

### Docs & tests

- docs: render the changelog - 929 releases ([`c6e9c05`](https://github.com/JLRoper/agent-worktree-gui/commit/c6e9c054eb5e2a584b4994a98ca86b0a320d5a19))

## v1.225.0 — 2026-12-03 · 3 commits

[`4df9775`](https://github.com/JLRoper/agent-worktree-gui/commit/4df9775539f768d0ddd3826550de3be6d9b94d2c) · [compare v1.224.0...v1.225.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.224.0...v1.225.0)

### Added

- feat(turns): name the real source in the turn head's one chip ([`4df9775`](https://github.com/JLRoper/agent-worktree-gui/commit/4df9775539f768d0ddd3826550de3be6d9b94d2c))

### Docs & tests

- test(initiatives): keep the tree fixture path relative ([`b693a92`](https://github.com/JLRoper/agent-worktree-gui/commit/b693a925e6d7982f50d9df991ccec54263fd37c1))
- docs: render the changelog - 928 releases ([`fc0d830`](https://github.com/JLRoper/agent-worktree-gui/commit/fc0d8304651ae0171163f4337d2e8e570579ed36))

## v1.224.0 — 2026-12-03 · 4 commits

[`268473e`](https://github.com/JLRoper/agent-worktree-gui/commit/268473ebdd85fbdc82c0468cd915444c99973876) · [compare v1.223.4...v1.224.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.223.4...v1.224.0)

### Added

- feat(initiatives): recency order on entry, with pins that keep their place ([`4e622cc`](https://github.com/JLRoper/agent-worktree-gui/commit/4e622ccf6ee6fcf5f24dbd56dcfb66f72340bce1))

### Docs & tests

- docs: record the auto-safe red as harness drift ([`62cdfb0`](https://github.com/JLRoper/agent-worktree-gui/commit/62cdfb0ec1ad0282235790b392ce4b3595f84e56))
- docs: render the changelog - 927 releases ([`5426a55`](https://github.com/JLRoper/agent-worktree-gui/commit/5426a55ce51661adaa49cbfb7decc471f8313947))

### Other

- chore: 1.224.0 - the version this landing carries ([`268473e`](https://github.com/JLRoper/agent-worktree-gui/commit/268473ebdd85fbdc82c0468cd915444c99973876))

## v1.223.4 — 2026-12-03 · 2 commits

[`9b788c5`](https://github.com/JLRoper/agent-worktree-gui/commit/9b788c5ce6947aada9ac746e741422069f9d58cc) · [compare v1.223.3...v1.223.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.223.3...v1.223.4)

### Docs & tests

- docs: render the changelog - 926 releases ([`5c4230f`](https://github.com/JLRoper/agent-worktree-gui/commit/5c4230f8e8d915105bacaddcf9abefc675f4c277))

### Other

- chore: 1.223.4 - the version this landing carries ([`9b788c5`](https://github.com/JLRoper/agent-worktree-gui/commit/9b788c5ce6947aada9ac746e741422069f9d58cc))

## v1.223.3 — 2026-12-03 · 3 commits

[`d8c38b9`](https://github.com/JLRoper/agent-worktree-gui/commit/d8c38b910375df7b3283ff6081cc92de72715030) · [compare v1.223.2...v1.223.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.223.2...v1.223.3)

### Fixed

- fix: verify-assistant drives its auto-safe TO in a real tree ([`d8c38b9`](https://github.com/JLRoper/agent-worktree-gui/commit/d8c38b910375df7b3283ff6081cc92de72715030))

### Docs & tests

- docs: name the landing note's version 1.223.2 ([`efbaa3b`](https://github.com/JLRoper/agent-worktree-gui/commit/efbaa3b714277a7cd9051007c002d501b6cf73aa))
- docs: render the changelog - 925 releases ([`d96e85c`](https://github.com/JLRoper/agent-worktree-gui/commit/d96e85c5d30beba9ddd71d18ad1af6d1210d89df))

## v1.223.2 — 2026-12-03 · 3 commits

[`fc786c4`](https://github.com/JLRoper/agent-worktree-gui/commit/fc786c4b3ae092683fd9195fe7cb5a9def701acc) · [compare v1.223.1...v1.223.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.223.1...v1.223.2)

### Added

- feat(initiatives): draw the ready count in the per-assistant strip ([`5085954`](https://github.com/JLRoper/agent-worktree-gui/commit/5085954c71fcaa4d64ad7ab52a54506c6acb00da))

### Docs & tests

- docs: render the changelog - 924 releases ([`31040dd`](https://github.com/JLRoper/agent-worktree-gui/commit/31040dda11b35fbab2afa45c54f4992687a19ed0))

### Other

- chore: 1.223.2 - the version this landing carries ([`fc786c4`](https://github.com/JLRoper/agent-worktree-gui/commit/fc786c4b3ae092683fd9195fe7cb5a9def701acc))

## v1.223.1 — 2026-12-03 · 4 commits

[`04294c0`](https://github.com/JLRoper/agent-worktree-gui/commit/04294c0b2e6c202fb19ccb8c75b3e1154d0dd5a0) · [compare v1.223.0...v1.223.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.223.0...v1.223.1)

### Docs & tests

- test(assistant): keep the loop fixture path relative ([`d0c3599`](https://github.com/JLRoper/agent-worktree-gui/commit/d0c3599974af3943018fb674205a68663caa318c))
- docs: render the changelog - 923 releases ([`4770804`](https://github.com/JLRoper/agent-worktree-gui/commit/477080491992289d6852798d7aee29ae6052779c))
- test(initiatives): the fold's tally carries the ready count the route writes ([`cac4297`](https://github.com/JLRoper/agent-worktree-gui/commit/cac429761242586c8e391be90456920feb377e73))

### Other

- chore: 1.223.1 - the version this landing carries ([`04294c0`](https://github.com/JLRoper/agent-worktree-gui/commit/04294c0b2e6c202fb19ccb8c75b3e1154d0dd5a0))

## v1.223.0 — 2026-12-03 · 4 commits

[`2dcdd1e`](https://github.com/JLRoper/agent-worktree-gui/commit/2dcdd1ef03a6275ad7cfaee05a061e1076c30ba3) · [compare v1.222.0...v1.223.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.222.0...v1.223.0)

### Added

- feat(assistant): a detected loop wakes its owner once per run and per tool ([`198008e`](https://github.com/JLRoper/agent-worktree-gui/commit/198008ec1789b65409be0ad7acf04a139ba30d7c))

### Docs & tests

- docs: render the changelog - 922 releases ([`70fc3a9`](https://github.com/JLRoper/agent-worktree-gui/commit/70fc3a95d0b9ae13873f11e65b5e319b445551cc))
- test(assistant): the loop wake names the tool, the count, the argument and the progress ([`6f383c0`](https://github.com/JLRoper/agent-worktree-gui/commit/6f383c0547a62984e79d22839496597320e45f7c))

### Other

- chore: 1.223.0 - the version this landing carries ([`2dcdd1e`](https://github.com/JLRoper/agent-worktree-gui/commit/2dcdd1ef03a6275ad7cfaee05a061e1076c30ba3))

## v1.222.0 — 2026-12-03 · 3 commits

[`f8457b4`](https://github.com/JLRoper/agent-worktree-gui/commit/f8457b40c963b579fccfa5c46e1ee2f2caf95baf) · [compare v1.221.1...v1.222.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.221.1...v1.222.0)

### Added

- feat(initiatives): page the cards, ten a page, over the filtered list ([`6be9f78`](https://github.com/JLRoper/agent-worktree-gui/commit/6be9f78455de655bf220e2f7f910be06623ef50b))

### Docs & tests

- docs: render the changelog - 921 releases ([`da7fd20`](https://github.com/JLRoper/agent-worktree-gui/commit/da7fd208a3a45c4f0ca21aff9699c74e5febac11))

### Other

- chore: 1.222.0 - the version this landing carries ([`f8457b4`](https://github.com/JLRoper/agent-worktree-gui/commit/f8457b40c963b579fccfa5c46e1ee2f2caf95baf))

## v1.221.1 — 2026-12-03 · 4 commits

[`68491d9`](https://github.com/JLRoper/agent-worktree-gui/commit/68491d9a59c32a8e843bbf9b583674bf8345be61) · [compare v1.221.0...v1.221.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.221.0...v1.221.1)

### Docs & tests

- docs: render the changelog - 920 releases ([`a2e814a`](https://github.com/JLRoper/agent-worktree-gui/commit/a2e814a1b66b1d02b5dec0a802b0785e0f2dc29e))
- test(initiatives): the link row's stub carries the classifier's chipStyle ([`d49e5ff`](https://github.com/JLRoper/agent-worktree-gui/commit/d49e5ffdac150a61eb2dd25d9a64b8f0a3cd430e))
- test(initiatives): the queued count names the ready state the route writes ([`53f588f`](https://github.com/JLRoper/agent-worktree-gui/commit/53f588f8fff431243eed00212ca83ba6dd6cb30e))

### Other

- chore: 1.221.1 - the version this landing carries ([`68491d9`](https://github.com/JLRoper/agent-worktree-gui/commit/68491d9a59c32a8e843bbf9b583674bf8345be61))

## v1.221.0 — 2026-12-03 · 3 commits

[`4379494`](https://github.com/JLRoper/agent-worktree-gui/commit/4379494823c39dbf14bfe3091f6e828b43bcd28a) · [compare v1.220.1...v1.221.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.220.1...v1.221.0)

### Added

- feat(initiatives): one search field over the cards' title, description and tag words ([`bf8a9fd`](https://github.com/JLRoper/agent-worktree-gui/commit/bf8a9fde16574987b7a8c3c24abd75cff8b684ae))

### Docs & tests

- docs: render the changelog - 919 releases ([`927377a`](https://github.com/JLRoper/agent-worktree-gui/commit/927377a603eda65b4543e248eec9929381b2869c))

### Other

- chore: 1.221.0 - the version this landing carries ([`4379494`](https://github.com/JLRoper/agent-worktree-gui/commit/4379494823c39dbf14bfe3091f6e828b43bcd28a))

## v1.220.1 — 2026-12-03 · 4 commits

[`24a0c65`](https://github.com/JLRoper/agent-worktree-gui/commit/24a0c653c34b0505f8c95d66626558162d983a7b) · [compare v1.220.0...v1.220.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.220.0...v1.220.1)

### Fixed

- fix(spawn): a dead run's tree takes a worker, and a reap saves its files ([`42618ec`](https://github.com/JLRoper/agent-worktree-gui/commit/42618ec69e16251c298c6e2c3230b8ab22072f41))

### Docs & tests

- docs: the Links tab's task line and the press, captured at 1.220.0 ([`3a900d9`](https://github.com/JLRoper/agent-worktree-gui/commit/3a900d99ee5cd67d4979fa44d7958ea4fda13800))
- docs: render the changelog - 918 releases ([`bfa7902`](https://github.com/JLRoper/agent-worktree-gui/commit/bfa79028b77af132e2384bc58c7cc54b27e0231f))

### Other

- chore: 1.220.1 - the version this landing carries ([`24a0c65`](https://github.com/JLRoper/agent-worktree-gui/commit/24a0c653c34b0505f8c95d66626558162d983a7b))

## v1.220.0 — 2026-12-03 · 5 commits

[`cbbc2a9`](https://github.com/JLRoper/agent-worktree-gui/commit/cbbc2a94587b78d895120a4d013eb5235014acb1) · [compare v1.219.0...v1.220.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.219.0...v1.220.0)

### Added

- feat(links): one kind to colour map, drawn by both surfaces ([`837eab2`](https://github.com/JLRoper/agent-worktree-gui/commit/837eab2f1788524650c0af6dee24b7af85cacc66))
- feat(links): a link's task is an assistant-qualified key, owned at read time ([`27aac39`](https://github.com/JLRoper/agent-worktree-gui/commit/27aac39a8268f57d36f8f47a9887c27b24df7da5))
- feat(links): the row names its owner, its M badge opens that assistant's chat ([`5cd2c3e`](https://github.com/JLRoper/agent-worktree-gui/commit/5cd2c3e84fe68592edea560eecfcda02e7b27b60))

### Docs & tests

- docs: render the changelog - 917 releases ([`a53e1ba`](https://github.com/JLRoper/agent-worktree-gui/commit/a53e1ba3b6368f1243c69ed203834dc6ff3cefbb))

### Other

- chore: 1.220.0 - the version this landing carries ([`cbbc2a9`](https://github.com/JLRoper/agent-worktree-gui/commit/cbbc2a94587b78d895120a4d013eb5235014acb1))

## v1.219.0 — 2026-12-03 · 3 commits

[`2f3a48e`](https://github.com/JLRoper/agent-worktree-gui/commit/2f3a48e5b0a4ad40dee2efe59ceb404d7c6e8d00) · [compare v1.218.0...v1.219.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.218.0...v1.219.0)

### Added

- feat(restart): let a turn ask for a forced same-version bounce ([`2f3a48e`](https://github.com/JLRoper/agent-worktree-gui/commit/2f3a48e5b0a4ad40dee2efe59ceb404d7c6e8d00))

### Docs & tests

- test(spawn): match the hyphen the re-link sentence writes ([`43e0429`](https://github.com/JLRoper/agent-worktree-gui/commit/43e04294a5a10d5320565faad516c259742a641c))
- docs: render the changelog - 916 releases ([`14cfe19`](https://github.com/JLRoper/agent-worktree-gui/commit/14cfe193962046a463a983851fe7bba3a7be23f2))

## v1.218.0 — 2026-12-03 · 5 commits

[`a691f66`](https://github.com/JLRoper/agent-worktree-gui/commit/a691f66fbfce26d2530b0b6eb5c3fa14c28afd0d) · [compare v1.217.0...v1.218.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.217.0...v1.218.0)

### Fixed

- fix(server): keep the boot Stage A meta seed while carrying rowOnly ([`0195de6`](https://github.com/JLRoper/agent-worktree-gui/commit/0195de66e0ea30eb46bd58bf6f374d6f70ff3018))

### Docs & tests

- test(spawn): name the SPAWN IN target relatively for the path guard ([`d9ea77a`](https://github.com/JLRoper/agent-worktree-gui/commit/d9ea77a00f863db004cce109ab07c23a14b51c8f))
- docs: render the changelog - 915 releases ([`030a9dc`](https://github.com/JLRoper/agent-worktree-gui/commit/030a9dcfb31a3e3b0209dfe0e191cc41c7e144ff))
- test(spawn): pin the documented AS-before-KIND order with the exact refused line ([`927203d`](https://github.com/JLRoper/agent-worktree-gui/commit/927203dab1ea6fd333f2c53d0f6336a9a2ec1320))

### Other

- chore: 1.218.0 - the version this landing carries ([`a691f66`](https://github.com/JLRoper/agent-worktree-gui/commit/a691f66fbfce26d2530b0b6eb5c3fa14c28afd0d))

## v1.217.0 — 2026-12-03 · 3 commits

[`c289484`](https://github.com/JLRoper/agent-worktree-gui/commit/c289484efa18c8264b87ffc1aecfe7d4d7010cb6) · [compare v1.216.1...v1.217.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.216.1...v1.217.0)

### Added

- feat(spawn): a keyless SPAWN can link its queue row with ROW <id> ([`641b055`](https://github.com/JLRoper/agent-worktree-gui/commit/641b0553cce58697787b5e54644fb5298f0da6ad))

### Docs & tests

- docs: render the changelog - 914 releases ([`e903239`](https://github.com/JLRoper/agent-worktree-gui/commit/e903239e7998830f888117712eadd5f52d68f5f7))

### Other

- chore: 1.217.0 - the version this landing carries ([`c289484`](https://github.com/JLRoper/agent-worktree-gui/commit/c289484efa18c8264b87ffc1aecfe7d4d7010cb6))

## v1.216.1 — 2026-12-03 · 3 commits

[`a5e8d78`](https://github.com/JLRoper/agent-worktree-gui/commit/a5e8d785cc09918bcfa5dcc2262efca68ce720f5) · [compare v1.216.0...v1.216.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.216.0...v1.216.1)

### Fixed

- fix(boot): persist the project meta in the tree cache so Stage A survives a restart ([`3ea84e3`](https://github.com/JLRoper/agent-worktree-gui/commit/3ea84e3755256ddd3ebf37aefa005db40d93536b))

### Docs & tests

- docs: render the changelog - 913 releases ([`1d9e25f`](https://github.com/JLRoper/agent-worktree-gui/commit/1d9e25f581a5d8b38a6b7dc7f17207d4fca1eb8e))

### Other

- chore: 1.216.1 - the version this landing carries ([`a5e8d78`](https://github.com/JLRoper/agent-worktree-gui/commit/a5e8d785cc09918bcfa5dcc2262efca68ce720f5))

## v1.216.0 — 2026-12-03 · 3 commits

[`045cf15`](https://github.com/JLRoper/agent-worktree-gui/commit/045cf15b50128d30d915b7497c224814cb525d6c) · [compare v1.215.3...v1.216.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.215.3...v1.216.0)

### Added

- feat(initiatives): one-line link rows, and Ctrl+arrow jumps to the top or bottom ([`b9d3d8b`](https://github.com/JLRoper/agent-worktree-gui/commit/b9d3d8bc459ec1f861b696daf3bcbb8610f5441c))

### Docs & tests

- docs: render the changelog - 912 releases ([`640cdf2`](https://github.com/JLRoper/agent-worktree-gui/commit/640cdf2c77469534e77b09d1950cfd8e4c25c9de))

### Other

- chore: 1.216.0 - the version this landing carries ([`045cf15`](https://github.com/JLRoper/agent-worktree-gui/commit/045cf15b50128d30d915b7497c224814cb525d6c))

## v1.215.3 — 2026-12-03 · 3 commits

[`c015c90`](https://github.com/JLRoper/agent-worktree-gui/commit/c015c90b1eda3bb46ebdd59fbc6daadc845657e5) · [compare v1.215.2...v1.215.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.215.2...v1.215.3)

### Performance

- perf(boot): serve the cached board and read the rows behind it (bootMode cached) ([`5c6c8db`](https://github.com/JLRoper/agent-worktree-gui/commit/5c6c8db517a50b155acd6fb2b112b21b3abf170b))

### Docs & tests

- docs: render the changelog - 911 releases ([`1ad9f83`](https://github.com/JLRoper/agent-worktree-gui/commit/1ad9f83e0e802e7bd45a14d11fffded0236a992e))

### Other

- chore: 1.215.3 - the version this landing carries ([`c015c90`](https://github.com/JLRoper/agent-worktree-gui/commit/c015c90b1eda3bb46ebdd59fbc6daadc845657e5))

## v1.215.2 — 2026-12-03 · 3 commits

[`8c5c45a`](https://github.com/JLRoper/agent-worktree-gui/commit/8c5c45a5b28bba1afeedd63269306acbe4613f69) · [compare v1.215.1...v1.215.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.215.1...v1.215.2)

### Performance

- perf(boot): take the header meta from the cache and refresh it behind the page ([`12bbddb`](https://github.com/JLRoper/agent-worktree-gui/commit/12bbddbc2ee59f6e02e1860ac124dc11eeba8cff))

### Docs & tests

- docs: render the changelog - 910 releases ([`6e970e8`](https://github.com/JLRoper/agent-worktree-gui/commit/6e970e816e2ea911a9f20c2e03c3d1837aba2463))

### Other

- chore: 1.215.2 - the version this landing carries ([`8c5c45a`](https://github.com/JLRoper/agent-worktree-gui/commit/8c5c45a5b28bba1afeedd63269306acbe4613f69))

## v1.215.1 — 2026-12-03 · 4 commits

[`4d81342`](https://github.com/JLRoper/agent-worktree-gui/commit/4d81342734f8ea98bcaa3120545a35e136e81e2b) · [compare v1.215.0...v1.215.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.215.0...v1.215.1)

### Performance

- perf(boot): paint while scanning, spread the backlog, seed the commit-date cache ([`b16a3f5`](https://github.com/JLRoper/agent-worktree-gui/commit/b16a3f5cb9d30669d7c691516082159e1a27887f))

### Docs & tests

- test: name the popup frame fixtures relatively, not by a drive-letter path ([`5125ba7`](https://github.com/JLRoper/agent-worktree-gui/commit/5125ba726b7a9baaca8eb5dfdd312357ce2254fc))
- docs: render the changelog - 909 releases ([`7aaafdf`](https://github.com/JLRoper/agent-worktree-gui/commit/7aaafdfe4f4a893fa08d5671a98160f0eee32ba7))

### Other

- chore: 1.215.1 - the version this landing carries ([`4d81342`](https://github.com/JLRoper/agent-worktree-gui/commit/4d81342734f8ea98bcaa3120545a35e136e81e2b))

## v1.215.0 — 2026-12-02 · 3 commits

[`d4100d5`](https://github.com/JLRoper/agent-worktree-gui/commit/d4100d53e4158efad4e0e0be0424d1d2cb3d461e) · [compare v1.214.5...v1.215.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.214.5...v1.215.0)

### Added

- feat: the deliverables popup drags by its head, resizes by its corner, and searches its rows ([`555b3c0`](https://github.com/JLRoper/agent-worktree-gui/commit/555b3c03e01f8d5e91fac02d52cb122b9367e543))

### Docs & tests

- docs: render the changelog - 908 releases ([`8767e47`](https://github.com/JLRoper/agent-worktree-gui/commit/8767e471ec66fb82892b5670bec4b8ebff8505ad))

### Other

- chore: 1.215.0 - the version this landing carries ([`d4100d5`](https://github.com/JLRoper/agent-worktree-gui/commit/d4100d53e4158efad4e0e0be0424d1d2cb3d461e))

## v1.214.5 — 2026-12-02 · 4 commits

[`5c3a3fe`](https://github.com/JLRoper/agent-worktree-gui/commit/5c3a3fe4703398a91728dc26cc3bfac0b11c37d7) · [compare v1.214.3...v1.214.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.214.3...v1.214.5)

### Fixed

- fix: a TODO IN target resolves to one list key, or is refused by name ([`c1902b4`](https://github.com/JLRoper/agent-worktree-gui/commit/c1902b41b53dcd91eb3c6a77baa109cb3c5f8356))

### Docs & tests

- docs: render the changelog - 907 releases ([`30a3da8`](https://github.com/JLRoper/agent-worktree-gui/commit/30a3da880910066ba60bba8a2ec602bf943024bc))
- test: build the TODO scope fixture paths without a drive-letter literal ([`d3b8abf`](https://github.com/JLRoper/agent-worktree-gui/commit/d3b8abf8b66a00c32c0b34e169ce4681fbc6d808))

### Other

- chore: 1.214.5 - the version this landing carries ([`5c3a3fe`](https://github.com/JLRoper/agent-worktree-gui/commit/5c3a3fe4703398a91728dc26cc3bfac0b11c37d7))

## v1.214.3 — 2026-12-02 · 4 commits

[`df9eac0`](https://github.com/JLRoper/agent-worktree-gui/commit/df9eac026f30464491d071910500a1e90656242e) · [compare v1.214.2...v1.214.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.214.2...v1.214.3)

### Fixed

- fix: the reports chip rides beside deliverables, and each row names its tree ([`de49c8b`](https://github.com/JLRoper/agent-worktree-gui/commit/de49c8b5a41e1b587dc869237d93a1087987ad6c))

### Docs & tests

- docs: render the changelog - 906 releases ([`486235d`](https://github.com/JLRoper/agent-worktree-gui/commit/486235d3c7216405ad9d6f0ee3e7d880d05f2dac))
- test: keep the report tree-name fixtures off drive-letter paths ([`9dd5b7a`](https://github.com/JLRoper/agent-worktree-gui/commit/9dd5b7ae091bc77843f1961dff4328a18ef9da3e))

### Other

- chore: 1.214.3 - the version this landing carries ([`df9eac0`](https://github.com/JLRoper/agent-worktree-gui/commit/df9eac026f30464491d071910500a1e90656242e))

## v1.214.2 — 2026-12-02 · 3 commits

[`bae366d`](https://github.com/JLRoper/agent-worktree-gui/commit/bae366da54127bc3d1940a36e66a5e269cb84414) · [compare v1.214.0...v1.214.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.214.0...v1.214.2)

### Performance

- perf(boot): cap the boot row read and skip empty old repos; stagger the fetch ([`b5a89b8`](https://github.com/JLRoper/agent-worktree-gui/commit/b5a89b8484a142a039769ca9bbf2e76758bd0e61))

### Docs & tests

- docs: render the changelog - 905 releases ([`16e9315`](https://github.com/JLRoper/agent-worktree-gui/commit/16e93157a8738d2d3129c0ad2e1acda968cdf4c4))

### Other

- chore: 1.214.2 - the version this landing carries ([`bae366d`](https://github.com/JLRoper/agent-worktree-gui/commit/bae366da54127bc3d1940a36e66a5e269cb84414))

## v1.214.0 — 2026-12-02 · 4 commits

[`1a35151`](https://github.com/JLRoper/agent-worktree-gui/commit/1a35151e0f948bd5985cfbc19f524169049b7a01) · [compare v1.213.0...v1.214.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.213.0...v1.214.0)

### Added

- feat: a delivery knows its task, and one deliverables list serves four scopes ([`bba4404`](https://github.com/JLRoper/agent-worktree-gui/commit/bba440486c04dc138fb654599f447a242eec3365))

### Docs & tests

- test: keep the card-deliverables fixtures off drive-letter paths ([`a37ccab`](https://github.com/JLRoper/agent-worktree-gui/commit/a37ccabc1dc0e5ff5a1ea3d58aef011c8acca2bc))
- docs: render the changelog - 904 releases ([`46a5191`](https://github.com/JLRoper/agent-worktree-gui/commit/46a51916a16626c9daaf33781d0c39c9c638536c))

### Other

- chore: 1.214.0 - the version this landing carries ([`1a35151`](https://github.com/JLRoper/agent-worktree-gui/commit/1a35151e0f948bd5985cfbc19f524169049b7a01))

## v1.213.0 — 2026-12-02 · 3 commits

[`94dfdfe`](https://github.com/JLRoper/agent-worktree-gui/commit/94dfdfe60474f76f6f253bba862174c970a0411e) · [compare v1.212.0...v1.213.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.212.0...v1.213.0)

### Added

- feat: a card's files and links popups list the conversation's deliverables ([`98ad01f`](https://github.com/JLRoper/agent-worktree-gui/commit/98ad01f12a4abc78c1c3bd4c6afa03a0c4dde7af))

### Docs & tests

- docs: render the changelog - 903 releases ([`562eaf0`](https://github.com/JLRoper/agent-worktree-gui/commit/562eaf0867c2ad2888afd12bc8ae9cd308ebd9c3))

### Other

- chore: 1.213.0 - the version this landing carries ([`94dfdfe`](https://github.com/JLRoper/agent-worktree-gui/commit/94dfdfe60474f76f6f253bba862174c970a0411e))

## v1.212.0 — 2026-12-02 · 4 commits

[`690fdc9`](https://github.com/JLRoper/agent-worktree-gui/commit/690fdc980fd465fb1aac0f664651dd830008b021) · [compare v1.211.1...v1.212.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.211.1...v1.212.0)

### Fixed

- fix: the pre-flight resolves the assistant exactly, so its unknown-assistant answer can fire ([`36995f4`](https://github.com/JLRoper/agent-worktree-gui/commit/36995f479fc1fd5418f97a940e7c1f4ce54f31df))

### Docs & tests

- docs: name the row-scope test and the two reads in tree-kinds ([`f643d73`](https://github.com/JLRoper/agent-worktree-gui/commit/f643d7314acee64ee2a0867b412b651aa7fb6869))
- docs: render the changelog - 902 releases ([`b519ea3`](https://github.com/JLRoper/agent-worktree-gui/commit/b519ea3c43d4f95268cb26a2ccae5d8624a25d20))

### Other

- A board-wide Links tab on one links registry (KEY-741984) (#1076) ([`690fdc9`](https://github.com/JLRoper/agent-worktree-gui/commit/690fdc980fd465fb1aac0f664651dd830008b021))

## v1.211.1 — 2026-12-02 · 3 commits

[`d4828ac`](https://github.com/JLRoper/agent-worktree-gui/commit/d4828acdb33352bcf224ab8ce9955a49074437a0) · [compare v1.211.0...v1.211.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.211.0...v1.211.1)

### Fixed

- fix: read a spawn's task id against the asking assistant's queue ([`57d20fa`](https://github.com/JLRoper/agent-worktree-gui/commit/57d20fa6fa4ff8533ae210cd0b0ff06598f7c762))

### Docs & tests

- docs: render the changelog - 901 releases ([`a907113`](https://github.com/JLRoper/agent-worktree-gui/commit/a9071139627e0862542c79b740e984bf046db206))

### Other

- chore: 1.211.1 - the version this landing carries ([`d4828ac`](https://github.com/JLRoper/agent-worktree-gui/commit/d4828acdb33352bcf224ab8ce9955a49074437a0))

## v1.211.0 — 2026-12-02 · 3 commits

[`9eb4ea0`](https://github.com/JLRoper/agent-worktree-gui/commit/9eb4ea0ecdd671d2b8ca6942b35bdf4e573ef3d0) · [compare v1.210.6...v1.211.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.6...v1.211.0)

### Added

- feat: name state backups with a short stamp under backups/ ([`ac71f12`](https://github.com/JLRoper/agent-worktree-gui/commit/ac71f123d654bb85a323cc974f8468c84d9fc0b4))

### Docs & tests

- docs: render the changelog - 900 releases ([`b77ff6f`](https://github.com/JLRoper/agent-worktree-gui/commit/b77ff6fdc8eec4f2adcc1cdd3c21f1b523bb4f74))

### Other

- chore: 1.211.0 - the version this landing carries ([`9eb4ea0`](https://github.com/JLRoper/agent-worktree-gui/commit/9eb4ea0ecdd671d2b8ca6942b35bdf4e573ef3d0))

## v1.210.6 — 2026-12-02 · 2 commits

[`10547b5`](https://github.com/JLRoper/agent-worktree-gui/commit/10547b5c55215f3f7189c46ca44310c13c2f8f4e) · [compare v1.210.5...v1.210.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.5...v1.210.6)

### Docs & tests

- docs: render the changelog - 899 releases ([`a5eb297`](https://github.com/JLRoper/agent-worktree-gui/commit/a5eb2975f39a6c3692e4e19598ea3c9e5ce8e694))

### Other

- Route a RULE line to the assistant whose turn wrote it (#1073) ([`10547b5`](https://github.com/JLRoper/agent-worktree-gui/commit/10547b5c55215f3f7189c46ca44310c13c2f8f4e))

## v1.210.5 — 2026-12-02 · 2 commits

[`4e2b22b`](https://github.com/JLRoper/agent-worktree-gui/commit/4e2b22b9e09f516294bff30bf479172fd153e88a) · [compare v1.210.4...v1.210.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.4...v1.210.5)

### Docs & tests

- docs: render the changelog - 898 releases ([`1d3c66d`](https://github.com/JLRoper/agent-worktree-gui/commit/1d3c66d28f9a5086efb8983828207525be0c5541))

### Other

- Refuse a bump to a number another release already holds (#1072) ([`4e2b22b`](https://github.com/JLRoper/agent-worktree-gui/commit/4e2b22b9e09f516294bff30bf479172fd153e88a))

## v1.210.4 — 2026-12-02 · 3 commits

[`67009a7`](https://github.com/JLRoper/agent-worktree-gui/commit/67009a78c374523028d3f8794fe73f7458850cb7) · [compare v1.210.3...v1.210.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.3...v1.210.4)

### Docs & tests

- docs: render the changelog - 897 releases ([`6cbf3de`](https://github.com/JLRoper/agent-worktree-gui/commit/6cbf3de61b5db36cc1315a9823259cc43e9d01ef))

### Other

- clarify: draw a settled turn's open question as a closed card ([`94c4f27`](https://github.com/JLRoper/agent-worktree-gui/commit/94c4f27b9b47187922aefd4443e1b5e9e4dad5d2))
- chore: 1.210.4 - the version this landing carries ([`67009a7`](https://github.com/JLRoper/agent-worktree-gui/commit/67009a78c374523028d3f8794fe73f7458850cb7))

## v1.210.3 — 2026-12-02 · 4 commits

[`8ce356c`](https://github.com/JLRoper/agent-worktree-gui/commit/8ce356c8055015e457b1ec8b483f741d657e1524) · [compare v1.210.2...v1.210.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.2...v1.210.3)

### Docs & tests

- docs: render the changelog - 896 releases ([`cbf2115`](https://github.com/JLRoper/agent-worktree-gui/commit/cbf2115017d4441dbff501dcae0ba05ac58d97e2))

### Other

- replay guard: resolve a SPAWN IN's bare worktree name before judging it ([`cc11a4b`](https://github.com/JLRoper/agent-worktree-gui/commit/cc11a4b852f4f775d947412e6ac391693aa90250))
- queue rows: a research row cut at the root closes on its own note ([`6384424`](https://github.com/JLRoper/agent-worktree-gui/commit/6384424f82692bce8529c17b7af8c8cc22de18a1))
- chore: 1.210.3 - the version this landing carries ([`8ce356c`](https://github.com/JLRoper/agent-worktree-gui/commit/8ce356c8055015e457b1ec8b483f741d657e1524))

## v1.210.2 — 2026-12-02 · 4 commits

[`f499a26`](https://github.com/JLRoper/agent-worktree-gui/commit/f499a264d035bd6973ccb17a9cb6cbbcad711e5b) · [compare v1.210.1...v1.210.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.1...v1.210.2)

### Docs & tests

- docs: render the changelog - 895 releases ([`e4a26e4`](https://github.com/JLRoper/agent-worktree-gui/commit/e4a26e4b380ec91e9c07c3d64ffc5f86911ada83))
- docs: render the changelog - 895 releases ([`a178bbd`](https://github.com/JLRoper/agent-worktree-gui/commit/a178bbdd7946597b347aea53502c8db48bca075e))

### Other

- a worker's question is stored and drawn bounded, and a cut one says so ([`e5225c0`](https://github.com/JLRoper/agent-worktree-gui/commit/e5225c0e13301da436876cb33f3367eef325d91b))
- chore: 1.210.2 - the version this landing carries ([`f499a26`](https://github.com/JLRoper/agent-worktree-gui/commit/f499a264d035bd6973ccb17a9cb6cbbcad711e5b))

## v1.210.1 — 2026-12-02 · 5 commits

[`6241718`](https://github.com/JLRoper/agent-worktree-gui/commit/6241718eb4f4a60a050372382638c2d3391a4d40) · [compare v1.210.0...v1.210.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.210.0...v1.210.1)

### Docs & tests

- tests: build the queue row fixture from the run's own drive root ([`67a062c`](https://github.com/JLRoper/agent-worktree-gui/commit/67a062cdf7707abf32053475c972c0b33ba54dfb))
- docs: render the changelog - 894 releases ([`92eea82`](https://github.com/JLRoper/agent-worktree-gui/commit/92eea82888e4dc55bb2f9dfb18bc326fa3164288))
- docs: render the changelog - 894 releases ([`fc639c0`](https://github.com/JLRoper/agent-worktree-gui/commit/fc639c03b48fabf8ef04b53c2ea7ea7584630ee3))

### Other

- queue rows: a research child closes in its parent by content ([`39a7e9a`](https://github.com/JLRoper/agent-worktree-gui/commit/39a7e9a9a220769f36b86ba2d522d98a09f67361))
- chore: 1.210.1 - the version this landing carries ([`6241718`](https://github.com/JLRoper/agent-worktree-gui/commit/6241718eb4f4a60a050372382638c2d3391a4d40))

## v1.210.0 — 2026-12-02 · 3 commits

[`f3b94e5`](https://github.com/JLRoper/agent-worktree-gui/commit/f3b94e56b8ef909cdd381bc4ff17688703babebb) · [compare v1.209.5...v1.210.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.5...v1.210.0)

### Docs & tests

- docs: render the changelog - 893 releases ([`11a977f`](https://github.com/JLRoper/agent-worktree-gui/commit/11a977f8c066b810bcc516770b0b67d0131095dc))

### Other

- queue rows: children, READY, and the closing rules ([`df85c82`](https://github.com/JLRoper/agent-worktree-gui/commit/df85c82dbd34eb31b233329c45bd2e2fc51a3451))
- chore: 1.210.0 - the version this landing carries ([`f3b94e5`](https://github.com/JLRoper/agent-worktree-gui/commit/f3b94e56b8ef909cdd381bc4ff17688703babebb))

## v1.209.5 — 2026-12-02 · 3 commits

[`bbd4958`](https://github.com/JLRoper/agent-worktree-gui/commit/bbd4958acfaf2011e16be574c7eb386450e68d30) · [compare v1.209.4...v1.209.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.4...v1.209.5)

### Docs & tests

- docs: render the changelog - 892 releases ([`7154d73`](https://github.com/JLRoper/agent-worktree-gui/commit/7154d73cbae36ff2a00c688141b966066a22690e))

### Other

- the lift press answers on a pre-lifted tree, and a pre-lift is not a grant ([`d897e26`](https://github.com/JLRoper/agent-worktree-gui/commit/d897e26422be8c31bfcbe790f7abde818d8fcb4b))
- chore: 1.209.5 - the version this landing carries ([`bbd4958`](https://github.com/JLRoper/agent-worktree-gui/commit/bbd4958acfaf2011e16be574c7eb386450e68d30))

## v1.209.4 — 2026-12-01 · 7 commits

[`bcea76c`](https://github.com/JLRoper/agent-worktree-gui/commit/bcea76c721d684d2c70f0a92fc90296b24395d05) · [compare v1.209.3...v1.209.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.3...v1.209.4)

### Docs & tests

- docs: render the changelog - 891 releases ([`8821344`](https://github.com/JLRoper/agent-worktree-gui/commit/8821344e49396432ec82bf3a05e74a9b6bec3397))

### Other

- the project bar labels the base, not the tree's kind ([`bfe2f3e`](https://github.com/JLRoper/agent-worktree-gui/commit/bfe2f3e0d195db5b7a7e45f956cbc7f7defae130))
- tests and the page gate read the base's words, and a save stores no new key ([`17de71e`](https://github.com/JLRoper/agent-worktree-gui/commit/17de71e6e09dce19172bf915a8c312612b7fcebd))
- the page gate proves the base: 106 checks, no stale bar assertions ([`8b5892c`](https://github.com/JLRoper/agent-worktree-gui/commit/8b5892c00947b01ddc81dfff6963942c123a2897))
- re-pin the css split for the base class rename ([`599e05e`](https://github.com/JLRoper/agent-worktree-gui/commit/599e05eb1e23d78cff8143ce39dea202e11da2be))
- Report a cut refused by policy as a refusal, not a worktree fault ([`8ca0c35`](https://github.com/JLRoper/agent-worktree-gui/commit/8ca0c35e8cdda9ec21397ee4bc51e70af5b20cb9))
- chore: 1.209.4 - the version this landing carries ([`bcea76c`](https://github.com/JLRoper/agent-worktree-gui/commit/bcea76c721d684d2c70f0a92fc90296b24395d05))

## v1.209.3 — 2026-12-01 · 3 commits

[`5f55a90`](https://github.com/JLRoper/agent-worktree-gui/commit/5f55a90e58d8faebbabd2559e2c6f65203074182) · [compare v1.209.2...v1.209.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.2...v1.209.3)

### Docs & tests

- docs: render the changelog - 890 releases ([`9bea2d6`](https://github.com/JLRoper/agent-worktree-gui/commit/9bea2d6cbe1cc2957172251f272fd363431cbd3e))

### Other

- State a KIND in every cutting brief fixture, so the brief tests measure the brief ([`684963d`](https://github.com/JLRoper/agent-worktree-gui/commit/684963ddc2eb38a905a6258ad6fdba416cbdaf62))
- chore: 1.209.3 - the version this landing carries ([`5f55a90`](https://github.com/JLRoper/agent-worktree-gui/commit/5f55a90e58d8faebbabd2559e2c6f65203074182))

## v1.209.2 — 2026-12-01 · 5 commits

[`8025924`](https://github.com/JLRoper/agent-worktree-gui/commit/8025924c614a34577fe2319b3d98a6dd8fce35b4) · [compare v1.209.1...v1.209.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.1...v1.209.2)

### Fixed

- fix(preflight): unlanded work is a reported note, never a refusal ([`5944a66`](https://github.com/JLRoper/agent-worktree-gui/commit/5944a66c680b29de89452c87d3781e7481c5bae5))

### Docs & tests

- docs: render the changelog - 889 releases ([`8f9b6ca`](https://github.com/JLRoper/agent-worktree-gui/commit/8f9b6ca20201a0518a3b420d8d6c76053508f850))
- tests: the note marker, and the three refusals that stay ([`b19da04`](https://github.com/JLRoper/agent-worktree-gui/commit/b19da04ff2d5564649528dc3cb0e9086857490fa))
- docs: a turnover landing runs ON the container ([`faaf5e0`](https://github.com/JLRoper/agent-worktree-gui/commit/faaf5e096f79220c42fff0596d521bc04898e664))

### Other

- chore: 1.209.2 - the version this landing carries ([`8025924`](https://github.com/JLRoper/agent-worktree-gui/commit/8025924c614a34577fe2319b3d98a6dd8fce35b4))

## v1.209.1 — 2026-12-01 · 7 commits

[`1ef5b01`](https://github.com/JLRoper/agent-worktree-gui/commit/1ef5b019845ef2b04de9518f42157b062359db5d) · [compare v1.209.0...v1.209.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.209.0...v1.209.1)

### Docs & tests

- docs: the review rule keeps its rank, and the stated-kind page carries the two done rules ([`f425c1f`](https://github.com/JLRoper/agent-worktree-gui/commit/f425c1ff15b4b77357b5f32bef49c1f2758ad2ce))
- tests: the review settle fixtures name no drive path, so the path gate stays clean ([`4a39b20`](https://github.com/JLRoper/agent-worktree-gui/commit/4a39b20c73836361b1d8e3bdc6d00303b9cd9b56))
- docs: render the changelog - 888 releases ([`e93210d`](https://github.com/JLRoper/agent-worktree-gui/commit/e93210d71f036c5ef651a20200862e8b030b09a7))
- docs(report): the release tag back-fill anchors v1.207.0 and v1.208.0 and audits four off-main tags ([`59e7664`](https://github.com/JLRoper/agent-worktree-gui/commit/59e7664c2838328d2e288ee208353a6fb84a1536))

### Other

- queue: the review wait reads as a wait, and the sweep proves the landed.js read ([`7ce6793`](https://github.com/JLRoper/agent-worktree-gui/commit/7ce679376e54cf75abf13563f486357f194f083a))
- chore(version-tags): pin the four off-main tags by name, and record the gate it leaves ([`9876746`](https://github.com/JLRoper/agent-worktree-gui/commit/987674688c4efcad847e0d3e6601fe053f67b2a1))
- chore: 1.209.1 - the version this landing carries ([`1ef5b01`](https://github.com/JLRoper/agent-worktree-gui/commit/1ef5b019845ef2b04de9518f42157b062359db5d))

## v1.209.0 — 2026-12-01 · 2 commits

[`dc2f367`](https://github.com/JLRoper/agent-worktree-gui/commit/dc2f367062db5ef74ade0f72e55813a2bb6ee877) · [compare v1.208.0...v1.209.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.208.0...v1.209.0)

### Other

- review rows: a review brief is research, and its row waits on the reviewed PR ([`5a4da1c`](https://github.com/JLRoper/agent-worktree-gui/commit/5a4da1c6a446f561fff51c4b0dfc75a832363692))
- chore: 1.209.0 - the version this landing carries ([`dc2f367`](https://github.com/JLRoper/agent-worktree-gui/commit/dc2f367062db5ef74ade0f72e55813a2bb6ee877))

## v1.208.0 — 2026-12-01 · 1 commit

[`7eda7a8`](https://github.com/JLRoper/agent-worktree-gui/commit/7eda7a888e3a7a6e4bebe7dc8c275af86cf9c9d4) · [compare v1.207.0...v1.208.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.207.0...v1.208.0)

### Other

- Cut guardrails: a stated KIND on every SPAWN, no sha pins, a fresh base ([`7eda7a8`](https://github.com/JLRoper/agent-worktree-gui/commit/7eda7a888e3a7a6e4bebe7dc8c275af86cf9c9d4))

## v1.207.0 — 2026-12-01 · 2 commits

[`b602f3e`](https://github.com/JLRoper/agent-worktree-gui/commit/b602f3ec8af80446484b4e92ba1c167692d53c28) · [compare v1.206.0...v1.207.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.206.0...v1.207.0)

### Docs & tests

- docs: the Ask owner page names its worktree relatively, not a folder on this machine ([`36b8e34`](https://github.com/JLRoper/agent-worktree-gui/commit/36b8e3469839b55262dc3e455406a2e3a0188945))

### Other

- remove the tree pipeline rung: a pipeline is a task's stage sequence ([`b602f3e`](https://github.com/JLRoper/agent-worktree-gui/commit/b602f3ec8af80446484b4e92ba1c167692d53c28))

## v1.206.0 — 2026-12-01 · 3 commits

[`adbdba1`](https://github.com/JLRoper/agent-worktree-gui/commit/adbdba17b90ea868c5cd362c8e0e75fcbd1379c2) · [compare v1.205.2...v1.206.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.205.2...v1.206.0)

### Added

- feat(clarify): a permanent Ask owner control on every card ([`d157ce1`](https://github.com/JLRoper/agent-worktree-gui/commit/d157ce1da64a63019897d6f1faf8a0426331704d))

### Docs & tests

- docs: render the changelog - 884 releases ([`48878d1`](https://github.com/JLRoper/agent-worktree-gui/commit/48878d152fea07fa3c81be214e9499cd6b9846f2))

### Other

- chore: 1.206.0 - the version this landing carries ([`adbdba1`](https://github.com/JLRoper/agent-worktree-gui/commit/adbdba17b90ea868c5cd362c8e0e75fcbd1379c2))

## v1.205.2 — 2026-12-01 · 6 commits

[`5dc6cf3`](https://github.com/JLRoper/agent-worktree-gui/commit/5dc6cf369437cc48648044f2b32a321d9c5a5380) · [compare v1.205.1...v1.205.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.205.1...v1.205.2)

### Fixed

- fix: a fan-out declaration is routing, so re-pointing one parks the live row ([`e2ccb7a`](https://github.com/JLRoper/agent-worktree-gui/commit/e2ccb7aa15ab05d1eb2542f0b4aa4336d22a045e))
- fix: a stage cut is not landing work, so the root guard lets a lane through ([`6552730`](https://github.com/JLRoper/agent-worktree-gui/commit/655273057bade65a0624f2bd6c79c4ab02998246))
- fix: the walk's seat fills the round hole, and the leftover writes a real settle ([`622f6e4`](https://github.com/JLRoper/agent-worktree-gui/commit/622f6e4ba196801b9cd420e3b62bf1d90ea58e29))

### Docs & tests

- docs: render the changelog - 883 releases ([`ae11512`](https://github.com/JLRoper/agent-worktree-gui/commit/ae115128d943ea8590fb34ae4b1010b955563a57))
- docs: row 906's evidence page - three findings, the counts, and what was not done ([`31c6a1e`](https://github.com/JLRoper/agent-worktree-gui/commit/31c6a1e552ffd091d2478abe8223906f24de39a2))

### Other

- chore: 1.205.2 - the version this landing carries ([`5dc6cf3`](https://github.com/JLRoper/agent-worktree-gui/commit/5dc6cf369437cc48648044f2b32a321d9c5a5380))

## v1.205.1 — 2026-12-01 · 4 commits

[`d676c5b`](https://github.com/JLRoper/agent-worktree-gui/commit/d676c5b9ec125d6bb7e8f630a05c77435843c53b) · [compare v1.205.0...v1.205.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.205.0...v1.205.1)

### Docs & tests

- docs: render the changelog - 882 releases ([`2abb847`](https://github.com/JLRoper/agent-worktree-gui/commit/2abb84746a2fee504af71d370407e71a1704a95a))

### Other

- Let the queue add take a pipeline and a stage in one act ([`59f988b`](https://github.com/JLRoper/agent-worktree-gui/commit/59f988bf17d86e491016dff616ef0f9bf782f7f6))
- tools: allowlist the frozen queue-add-stage record's own transcript path ([`192ca3b`](https://github.com/JLRoper/agent-worktree-gui/commit/192ca3b1b673931e63194dfc02a5cef42c1695b0))
- chore: 1.205.1 - the version this landing carries ([`d676c5b`](https://github.com/JLRoper/agent-worktree-gui/commit/d676c5b9ec125d6bb7e8f630a05c77435843c53b))

## v1.205.0 — 2026-12-01 · 2 commits

[`7f6084d`](https://github.com/JLRoper/agent-worktree-gui/commit/7f6084daa3ca2a90a635b3b343fde4e32c494df6) · [compare v1.204.2...v1.205.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.204.2...v1.205.0)

### Added

- feat(pipeline): carry a stage's self-check and run it from the runtime bundle (1.205.0) (#1053) ([`7f6084d`](https://github.com/JLRoper/agent-worktree-gui/commit/7f6084daa3ca2a90a635b3b343fde4e32c494df6))

### Docs & tests

- docs: render the changelog - 881 releases ([`19a0684`](https://github.com/JLRoper/agent-worktree-gui/commit/19a06845c7e191364acb00738dbdcc2999ce1a96))

## v1.204.2 — 2026-12-01 · 2 commits

[`945df54`](https://github.com/JLRoper/agent-worktree-gui/commit/945df54bb25ecfabfd8267ca27f35a728c97a513) · [compare v1.204.1...v1.204.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.204.1...v1.204.2)

### Docs & tests

- docs: render the changelog - 880 releases ([`42a5f03`](https://github.com/JLRoper/agent-worktree-gui/commit/42a5f03bc97f5f5916dc4c29a596159ca3cf28ac))

### Other

- worktree layers: one cut receipt, a lane refusal before the tree, three trees per branch, the census, and rule 4 keeping the child tree (#1052) ([`945df54`](https://github.com/JLRoper/agent-worktree-gui/commit/945df54bb25ecfabfd8267ca27f35a728c97a513))

## v1.204.1 — 2026-11-30 · 3 commits

[`c631715`](https://github.com/JLRoper/agent-worktree-gui/commit/c6317152df9f87b8d59c8a6957dcc87911d6f867) · [compare v1.204.0...v1.204.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.204.0...v1.204.1)

### Fixed

- fix(kind): a child cut is I or R, a pre-lift keeps its letter, and a non-T tree refuses a push and a landing ([`70ba765`](https://github.com/JLRoper/agent-worktree-gui/commit/70ba765de08b1e985ef77406b54a4e653e259cb3))

### Docs & tests

- docs: render the changelog - 879 releases ([`95755fc`](https://github.com/JLRoper/agent-worktree-gui/commit/95755fcb77789716b43bfc5a7b847064822128c7))

### Other

- chore: 1.204.1 - the version this landing carries ([`c631715`](https://github.com/JLRoper/agent-worktree-gui/commit/c6317152df9f87b8d59c8a6957dcc87911d6f867))

## v1.204.0 — 2026-11-30 · 2 commits

[`a9850cd`](https://github.com/JLRoper/agent-worktree-gui/commit/a9850cdb6e001e027a69f71851981a3eb517fd25) · [compare v1.203.44...v1.204.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.44...v1.204.0)

### Added

- feat(settings): state the turnover workflow in a read-only tab (1.204.0) ([`a9850cd`](https://github.com/JLRoper/agent-worktree-gui/commit/a9850cdb6e001e027a69f71851981a3eb517fd25))

### Docs & tests

- docs: render the changelog - 878 releases ([`ca5138a`](https://github.com/JLRoper/agent-worktree-gui/commit/ca5138abd405a927cd3ee8cb182cd1bfd2945889))

## v1.203.44 — 2026-11-30 · 5 commits

[`adc293a`](https://github.com/JLRoper/agent-worktree-gui/commit/adc293a10357095dd4e3fa8c8c3d4c200a1cac23) · [compare v1.203.43...v1.203.44](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.43...v1.203.44)

### Fixed

- fix(worktrees): a child cuts only from a turnover branch, a landing removes its tree, one campaign is one project ([`f548f91`](https://github.com/JLRoper/agent-worktree-gui/commit/f548f91c3f26dad4598ec1c6dbbd0a47849cbc22))
- fix(worktrees): a landing keeps the child tree, and a census reads every tree ([`123cf81`](https://github.com/JLRoper/agent-worktree-gui/commit/123cf81c03ccf8e370c8ac2286ad8302e9ae992e))

### Docs & tests

- docs: render the changelog - 877 releases ([`058229b`](https://github.com/JLRoper/agent-worktree-gui/commit/058229bead5efa5aed82b52f2f4182eb092bab27))
- test(worktrees): pin the five rules that make stacked layers impossible ([`b8401ed`](https://github.com/JLRoper/agent-worktree-gui/commit/b8401ed009d6679d097a4b4fb95b79f9c29c2a66))

### Other

- chore: 1.203.44 - the version this landing carries ([`adc293a`](https://github.com/JLRoper/agent-worktree-gui/commit/adc293a10357095dd4e3fa8c8c3d4c200a1cac23))

## v1.203.43 — 2026-11-30 · 2 commits

[`ba33b67`](https://github.com/JLRoper/agent-worktree-gui/commit/ba33b67ee5f008238dc2ef7b886a12aff98e0fd8) · [compare v1.203.42...v1.203.43](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.42...v1.203.43)

### Fixed

- fix(assistant): read AS after the FROM ref so a phrase is not the project name (1.203.43) (#1048) ([`ba33b67`](https://github.com/JLRoper/agent-worktree-gui/commit/ba33b67ee5f008238dc2ef7b886a12aff98e0fd8))

### Docs & tests

- docs: render the changelog - 876 releases ([`af66a8c`](https://github.com/JLRoper/agent-worktree-gui/commit/af66a8ca19d0f07a4e1452aa75501599bbe3d917))

## v1.203.42 — 2026-11-30 · 2 commits

[`e428ab6`](https://github.com/JLRoper/agent-worktree-gui/commit/e428ab6f8bd163a9bd2f42ebe541df005d72c6b6) · [compare v1.203.41...v1.203.42](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.41...v1.203.42)

### Fixed

- fix(turns): a submitted turn brings its own page of five into view (1.203.42) (#1047) ([`e428ab6`](https://github.com/JLRoper/agent-worktree-gui/commit/e428ab6f8bd163a9bd2f42ebe541df005d72c6b6))

### Docs & tests

- docs: render the changelog - 875 releases ([`8a69b1e`](https://github.com/JLRoper/agent-worktree-gui/commit/8a69b1efde569d707ac8ba8abfd41abe77a82a53))

## v1.203.41 — 2026-11-30 · 2 commits

[`d9f3047`](https://github.com/JLRoper/agent-worktree-gui/commit/d9f3047eea8fc47dc19d0a6e86dee1f87feed09a) · [compare v1.203.40...v1.203.41](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.40...v1.203.41)

### Docs & tests

- docs: render the changelog - 874 releases ([`de92d84`](https://github.com/JLRoper/agent-worktree-gui/commit/de92d84bdf669e8b53e1c16a695b93c6de23f4c3))
- docs: the Menu pre-push guard - three unwired trees wired, and the two cut paths that skip it (1.203.41) ([`d9f3047`](https://github.com/JLRoper/agent-worktree-gui/commit/d9f3047eea8fc47dc19d0a6e86dee1f87feed09a))

## v1.203.40 — 2026-11-30 · 2 commits

[`b8c9a00`](https://github.com/JLRoper/agent-worktree-gui/commit/b8c9a003d4f2d3d8694bf4e1772afa1873987fe1) · [compare v1.203.39...v1.203.40](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.39...v1.203.40)

### Docs & tests

- docs: render the changelog - 873 releases ([`1ffffc1`](https://github.com/JLRoper/agent-worktree-gui/commit/1ffffc19552ee397af4f6c678f00f4a55d58bc07))
- test(turnover-ask): repin the branch name to the phrase-only shape PR #1029 ships (1.203.40) (#1045) ([`b8c9a00`](https://github.com/JLRoper/agent-worktree-gui/commit/b8c9a003d4f2d3d8694bf4e1772afa1873987fe1))

## v1.203.39 — 2026-11-30 · 2 commits

[`5ef7ed2`](https://github.com/JLRoper/agent-worktree-gui/commit/5ef7ed239862df831ed07390af658a26f08bb0cb) · [compare v1.203.38...v1.203.39](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.38...v1.203.39)

### Docs & tests

- docs: render the changelog - 872 releases ([`d2e1804`](https://github.com/JLRoper/agent-worktree-gui/commit/d2e18045a3bd5f6be7860fd3e1a3cdb2e1546816))
- docs: row 827 - the page-timing draft tree is unlocked and removed (1.203.39) (#1043) ([`5ef7ed2`](https://github.com/JLRoper/agent-worktree-gui/commit/5ef7ed239862df831ed07390af658a26f08bb0cb))

## v1.203.38 — 2026-11-30 · 2 commits

[`04f2349`](https://github.com/JLRoper/agent-worktree-gui/commit/04f234988a305a05a51a2f5d799721cb5c91d4f5) · [compare v1.203.36...v1.203.38](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.36...v1.203.38)

### Fixed

- fix(watchdog): the box is the gate the brief declares, never a call in flight (1.203.38) (#1044) ([`04f2349`](https://github.com/JLRoper/agent-worktree-gui/commit/04f234988a305a05a51a2f5d799721cb5c91d4f5))

### Docs & tests

- docs: render the changelog - 871 releases ([`02924a5`](https://github.com/JLRoper/agent-worktree-gui/commit/02924a56a48063e820b6fd93e492f6b2389d7420))

## v1.203.36 — 2026-11-30 · 2 commits

[`baff872`](https://github.com/JLRoper/agent-worktree-gui/commit/baff872c6127384e61e238728ed7133335b49b30) · [compare v1.203.35...v1.203.36](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.35...v1.203.36)

### Added

- feat(header): one switch per header button, Review off by default, no assistant alert count (1.203.36) (#1042) ([`baff872`](https://github.com/JLRoper/agent-worktree-gui/commit/baff872c6127384e61e238728ed7133335b49b30))

### Docs & tests

- docs: render the changelog - 870 releases ([`89120d4`](https://github.com/JLRoper/agent-worktree-gui/commit/89120d4b7f9e223024cbc6a02ec61883eb5be616))

## v1.203.35 — 2026-11-30 · 2 commits

[`6ac59dc`](https://github.com/JLRoper/agent-worktree-gui/commit/6ac59dc5ea72656401e473e262b3cd8b313f2f89) · [compare v1.203.34...v1.203.35](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.34...v1.203.35)

### Fixed

- fix(spawn): key reuse on the row or the phrase, never shared brief words (#1041) ([`6ac59dc`](https://github.com/JLRoper/agent-worktree-gui/commit/6ac59dc5ea72656401e473e262b3cd8b313f2f89))

### Docs & tests

- docs: render the changelog - 869 releases ([`74ff037`](https://github.com/JLRoper/agent-worktree-gui/commit/74ff037d9fcae2b55bb1bdd3aa17d2d0782d8087))

## v1.203.34 — 2026-11-30 · 2 commits

[`8262000`](https://github.com/JLRoper/agent-worktree-gui/commit/8262000b6c9d30ddff675c0c85c24ca201d2cf59) · [compare v1.203.33...v1.203.34](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.33...v1.203.34)

### Added

- feat(initiatives): the Links Add form is a disclosure, and the folded card counts the links (1.203.34) (#1040) ([`8262000`](https://github.com/JLRoper/agent-worktree-gui/commit/8262000b6c9d30ddff675c0c85c24ca201d2cf59))

### Docs & tests

- docs: render the changelog - 868 releases ([`39e082b`](https://github.com/JLRoper/agent-worktree-gui/commit/39e082bccdf61499b93ef03a86d84e52331feb1c))

## v1.203.33 — 2026-11-30 · 3 commits

[`5be83d0`](https://github.com/JLRoper/agent-worktree-gui/commit/5be83d0d77b75fa86175c4ce42d5b30d0d8332a1) · [compare v1.203.32...v1.203.33](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.32...v1.203.33)

### Fixed

- fix(test): the push hook runs under Git's own shell ([`7beaeff`](https://github.com/JLRoper/agent-worktree-gui/commit/7beaeff315abba54b3644b1638661ceb412f4024))
- fix(test): forget the scan cache when the base moves in the fixture ([`4c5ed3f`](https://github.com/JLRoper/agent-worktree-gui/commit/4c5ed3f17cf55f649174792a83df34c120480204))

### Other

- chore: 1.203.33 - the version this landing carries ([`5be83d0`](https://github.com/JLRoper/agent-worktree-gui/commit/5be83d0d77b75fa86175c4ce42d5b30d0d8332a1))

## v1.203.32 — 2026-11-30 · 1 commit

[`c8960cf`](https://github.com/JLRoper/agent-worktree-gui/commit/c8960cfaaf79a57bf0fc79edc5cabbcb652971d4) · [compare v1.203.31...v1.203.32](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.31...v1.203.32)

### Fixed

- fix(board): a transient open of the Unattached agents card no longer outlives the load (1.203.32) (#1038) ([`c8960cf`](https://github.com/JLRoper/agent-worktree-gui/commit/c8960cfaaf79a57bf0fc79edc5cabbcb652971d4))

## v1.203.31 — 2026-11-30 · 1 commit

[`c12d139`](https://github.com/JLRoper/agent-worktree-gui/commit/c12d1393c22d963f5c6f395ee0b103700d45544a) · [compare v1.203.30...v1.203.31](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.30...v1.203.31)

### Docs & tests

- test(fetch): build the fixture project path from the temp root (1.203.31) (#1037) ([`c12d139`](https://github.com/JLRoper/agent-worktree-gui/commit/c12d1393c22d963f5c6f395ee0b103700d45544a))

## v1.203.30 — 2026-11-30 · 2 commits

[`9dec3ed`](https://github.com/JLRoper/agent-worktree-gui/commit/9dec3ed588d29a16435b71c8d8f369754cdfa229) · [compare v1.203.29...v1.203.30](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.29...v1.203.30)

### Docs & tests

- docs: render the changelog - 864 releases ([`2a40e3c`](https://github.com/JLRoper/agent-worktree-gui/commit/2a40e3cf372174cae34a4d0d07895575dfbaa969))
- docs(row-829): the container branch recovery manifest, 145 branches and 4 remote heads deleted (1.203.30) (#1036) ([`9dec3ed`](https://github.com/JLRoper/agent-worktree-gui/commit/9dec3ed588d29a16435b71c8d8f369754cdfa229))

## v1.203.29 — 2026-11-30 · 2 commits

[`bdf35ca`](https://github.com/JLRoper/agent-worktree-gui/commit/bdf35cae0a9c4b691d9547a22df659c8f7f5b2b3) · [compare v1.203.28...v1.203.29](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.28...v1.203.29)

### Docs & tests

- docs: render the changelog - 863 releases ([`ca87160`](https://github.com/JLRoper/agent-worktree-gui/commit/ca8716051a49316149ab9afc31b2bd6a75152b1e))
- test(board): one named stub table, every chip refresher named by the page, and the shipped landing chip driven (1.203.24) (#1033) ([`bdf35ca`](https://github.com/JLRoper/agent-worktree-gui/commit/bdf35cae0a9c4b691d9547a22df659c8f7f5b2b3))

## v1.203.28 — 2026-11-30 · 3 commits

[`8dea1c3`](https://github.com/JLRoper/agent-worktree-gui/commit/8dea1c3caebe7177212c533563b34539d3d52fd2) · [compare v1.203.26...v1.203.28](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.26...v1.203.28)

### Performance

- perf(fetch): hold a failed project for its cadence; fetch SEFL HTTPS through SSH ([`e226f27`](https://github.com/JLRoper/agent-worktree-gui/commit/e226f2741e689614220b081ef273accade185c5c))

### Docs & tests

- docs: render the changelog - 862 releases ([`7368e93`](https://github.com/JLRoper/agent-worktree-gui/commit/7368e931a728dfcfaf8db2454bbe3400d2a2c618))

### Other

- chore: 1.203.28 - the version this landing carries ([`8dea1c3`](https://github.com/JLRoper/agent-worktree-gui/commit/8dea1c3caebe7177212c533563b34539d3d52fd2))

## v1.203.26 — 2026-11-30 · 2 commits

[`661e5e2`](https://github.com/JLRoper/agent-worktree-gui/commit/661e5e27b58d74e819a1d203f98905ce43f3b391) · [compare v1.203.25...v1.203.26](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.25...v1.203.26)

### Fixed

- fix(chat): a submitted reply latches the session pane to its newest turn (#1034) ([`661e5e2`](https://github.com/JLRoper/agent-worktree-gui/commit/661e5e27b58d74e819a1d203f98905ce43f3b391))

### Docs & tests

- docs: render the changelog - 861 releases ([`438042f`](https://github.com/JLRoper/agent-worktree-gui/commit/438042f576f479dc032b5d759ee723fe97ec6cd2))

## v1.203.25 — 2026-11-30 · 3 commits

[`a97b6ee`](https://github.com/JLRoper/agent-worktree-gui/commit/a97b6ee57733c748ae6d33f20bc6de9626ae5bab) · [compare v1.203.23...v1.203.25](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.23...v1.203.25)

### Fixed

- fix(push): the guard finds its shell tools on Windows; round names invalidate without a tab ([`0c5cb2c`](https://github.com/JLRoper/agent-worktree-gui/commit/0c5cb2ca305618a68fa6cb185554404484926a4e))

### Docs & tests

- docs: render the changelog - 860 releases ([`b887dd4`](https://github.com/JLRoper/agent-worktree-gui/commit/b887dd49297dbaf8f95ebd65b7deb30f84cb86a6))

### Other

- chore: 1.203.25 - the version this landing carries ([`a97b6ee`](https://github.com/JLRoper/agent-worktree-gui/commit/a97b6ee57733c748ae6d33f20bc6de9626ae5bab))

## v1.203.23 — 2026-11-30 · 3 commits

[`df94c94`](https://github.com/JLRoper/agent-worktree-gui/commit/df94c942cb488b168b3939b48d4ef9efa36c0ee4) · [compare v1.203.22...v1.203.23](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.22...v1.203.23)

### Fixed

- fix(settings): drop the memoised texts before a settings repaint ([`a4332a4`](https://github.com/JLRoper/agent-worktree-gui/commit/a4332a4f76b9f328d19a5d98dde372ee6dfe0ea1))

### Docs & tests

- docs: render the changelog - 859 releases ([`e8e86d7`](https://github.com/JLRoper/agent-worktree-gui/commit/e8e86d70c21989011aaf9f1254e787ecc8b836f5))

### Other

- chore: 1.203.23 - the version this landing carries ([`df94c94`](https://github.com/JLRoper/agent-worktree-gui/commit/df94c942cb488b168b3939b48d4ef9efa36c0ee4))

## v1.203.22 — 2026-11-30 · 3 commits

[`98c23ca`](https://github.com/JLRoper/agent-worktree-gui/commit/98c23caeb140f5f4b52a28188d91f0bc707f9843) · [compare v1.203.21...v1.203.22](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.21...v1.203.22)

### Fixed

- fix(board): the owner write and the memoised snapshot after a write ([`e6575f6`](https://github.com/JLRoper/agent-worktree-gui/commit/e6575f68b72ed9aaa712c22a748efa9ed6a5d445))

### Docs & tests

- docs: render the changelog - 858 releases ([`0b800d4`](https://github.com/JLRoper/agent-worktree-gui/commit/0b800d449c299358552fe7082f1fdf049ea3e46c))

### Other

- chore: 1.203.22 - the version this landing carries ([`98c23ca`](https://github.com/JLRoper/agent-worktree-gui/commit/98c23caeb140f5f4b52a28188d91f0bc707f9843))

## v1.203.21 — 2026-11-30 · 2 commits

[`551d4d6`](https://github.com/JLRoper/agent-worktree-gui/commit/551d4d6e8399f52d7b49fa403bc8818cd4a41700) · [compare v1.203.20...v1.203.21](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.20...v1.203.21)

### Added

- feat: name every tree after what it does - SPAWN AS, phrase turnover branches, phrase worktree folders (#1029) ([`551d4d6`](https://github.com/JLRoper/agent-worktree-gui/commit/551d4d6e8399f52d7b49fa403bc8818cd4a41700))

### Docs & tests

- docs: render the changelog - 857 releases ([`c0e38f5`](https://github.com/JLRoper/agent-worktree-gui/commit/c0e38f51035f7f085441db3c8c4daa44952fa844))

## v1.203.20 — 2026-11-29 · 2 commits

[`2c1e6d7`](https://github.com/JLRoper/agent-worktree-gui/commit/2c1e6d7e6c959da9a932a7d8f6677976dd8ae2f5) · [compare v1.203.18...v1.203.20](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.18...v1.203.20)

### Fixed

- fix(harness): register verify:snapshot-worker as the live gate it declares (#1027) ([`2c1e6d7`](https://github.com/JLRoper/agent-worktree-gui/commit/2c1e6d7e6c959da9a932a7d8f6677976dd8ae2f5))

### Docs & tests

- docs: render the changelog - 856 releases ([`004cfae`](https://github.com/JLRoper/agent-worktree-gui/commit/004cfae6d993c86376c5faad48b65f0c0105d5ad))

## v1.203.18 — 2026-11-29 · 3 commits

[`6dc814f`](https://github.com/JLRoper/agent-worktree-gui/commit/6dc814f635f3d43ff23aa2831a8d2102251813b5) · [compare v1.203.16...v1.203.18](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.16...v1.203.18)

### Fixed

- fix(gate): the force-exit crashes, the board chip stub, and the stale-build comparison ([`6291c62`](https://github.com/JLRoper/agent-worktree-gui/commit/6291c62637263a59598c3fe2872a0bc449097e12))

### Docs & tests

- docs: render the changelog - 855 releases ([`9f81844`](https://github.com/JLRoper/agent-worktree-gui/commit/9f8184406a3110289ff073756f94c3e45b3ae11f))

### Other

- chore: 1.203.18 - the version this landing carries ([`6dc814f`](https://github.com/JLRoper/agent-worktree-gui/commit/6dc814f635f3d43ff23aa2831a8d2102251813b5))

## v1.203.16 — 2026-11-29 · 3 commits

[`2a1fd8e`](https://github.com/JLRoper/agent-worktree-gui/commit/2a1fd8e25e9798959a7a52a7dac208505ed999fc) · [compare v1.203.15...v1.203.16](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.15...v1.203.16)

### Fixed

- fix(board): an assistant thread never reaches the Agents panel ([`9d0b320`](https://github.com/JLRoper/agent-worktree-gui/commit/9d0b32091872dc92d52ef2da861492e5800499e5))

### Docs & tests

- docs: render the changelog - 854 releases ([`61e6f24`](https://github.com/JLRoper/agent-worktree-gui/commit/61e6f242726bfdf4b5dd63e04d22efd2df5e2ee3))

### Other

- chore: 1.203.16 - the version this landing carries ([`2a1fd8e`](https://github.com/JLRoper/agent-worktree-gui/commit/2a1fd8e25e9798959a7a52a7dac208505ed999fc))

## v1.203.15 — 2026-11-29 · 2 commits

[`6a3b52b`](https://github.com/JLRoper/agent-worktree-gui/commit/6a3b52b42bf4e6139c63e7b7ea63dd52a46c3fd2) · [compare v1.203.14...v1.203.15](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.14...v1.203.15)

### Fixed

- fix(test): pack a wide changed set into runs that fit the command line (#1025) ([`6a3b52b`](https://github.com/JLRoper/agent-worktree-gui/commit/6a3b52b42bf4e6139c63e7b7ea63dd52a46c3fd2))

### Docs & tests

- docs: render the changelog - 853 releases ([`971a4a1`](https://github.com/JLRoper/agent-worktree-gui/commit/971a4a192fe0d1840887244d5bacc48c42c59784))

## v1.203.14 — 2026-11-29 · 3 commits

[`534223f`](https://github.com/JLRoper/agent-worktree-gui/commit/534223f2afc60bcf541f2760cd4432a7a10e8a08) · [compare v1.203.12...v1.203.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.12...v1.203.14)

### Performance

- perf(scan): four rows per project, not two, and no global slot ([`5e7128d`](https://github.com/JLRoper/agent-worktree-gui/commit/5e7128dc9dac6443ad9f1005f76c1c3b8581070b))

### Docs & tests

- docs: render the changelog - 852 releases ([`29631c3`](https://github.com/JLRoper/agent-worktree-gui/commit/29631c3eb4710d884b01f6268d61883a67021456))

### Other

- chore: 1.203.14 - the version this landing carries ([`534223f`](https://github.com/JLRoper/agent-worktree-gui/commit/534223f2afc60bcf541f2760cd4432a7a10e8a08))

## v1.203.12 — 2026-11-29 · 2 commits

[`f5cd1e1`](https://github.com/JLRoper/agent-worktree-gui/commit/f5cd1e1d43242f7ac97679f76e96d14858cba487) · [compare v1.203.11...v1.203.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.11...v1.203.12)

### Fixed

- fix: the worktree column's floor reserves the name its line leaves (#1023) ([`f5cd1e1`](https://github.com/JLRoper/agent-worktree-gui/commit/f5cd1e1d43242f7ac97679f76e96d14858cba487))

### Docs & tests

- docs: render the changelog - 851 releases ([`df3e63e`](https://github.com/JLRoper/agent-worktree-gui/commit/df3e63e7be08544be04231a7bbd582f6f049df07))

## v1.203.11 — 2026-11-29 · 4 commits

[`5099870`](https://github.com/JLRoper/agent-worktree-gui/commit/5099870ede16d81ca1ae98396c919448643621d5) · [compare v1.203.8...v1.203.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.8...v1.203.11)

### Performance

- perf(boot): a live boot, four rows at a time, and the snapshot off the main thread ([`3668d12`](https://github.com/JLRoper/agent-worktree-gui/commit/3668d12efbadec16cd0f193e4d12f0abd82416b5))

### Docs & tests

- docs: render the changelog - 850 releases ([`6475e69`](https://github.com/JLRoper/agent-worktree-gui/commit/6475e695f82e21061ab76a9b21cd2e686a72c1cb))

### Other

- Landing privilege per project: PR-only by default, self-merge where the repo is ours (#1021) ([`2a06351`](https://github.com/JLRoper/agent-worktree-gui/commit/2a06351802967fbde49220f26175076a4e85d8f8))
- chore: 1.203.11 - the version this landing carries ([`5099870`](https://github.com/JLRoper/agent-worktree-gui/commit/5099870ede16d81ca1ae98396c919448643621d5))

## v1.203.8 — 2026-11-29 · 2 commits

[`39b98a2`](https://github.com/JLRoper/agent-worktree-gui/commit/39b98a27511ea7600535a9e06fc6b35e59bea4c3) · [compare v1.203.7...v1.203.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.7...v1.203.8)

### Fixed

- fix: the reasoning-runs store test waits for the write, not the timer (#1020) ([`39b98a2`](https://github.com/JLRoper/agent-worktree-gui/commit/39b98a27511ea7600535a9e06fc6b35e59bea4c3))

### Docs & tests

- docs: render the changelog - 849 releases ([`1c7ed4e`](https://github.com/JLRoper/agent-worktree-gui/commit/1c7ed4ef19167ee5f3bbd6b2c89d9e7395330d88))

## v1.203.7 — 2026-11-29 · 2 commits

[`cd044e4`](https://github.com/JLRoper/agent-worktree-gui/commit/cd044e4b765ce1c618dd631879a7d3870606b969) · [compare v1.203.6...v1.203.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.6...v1.203.7)

### Fixed

- fix: the watchdog fixture builds its drive paths at runtime, so a branch carrying main passes the path gate (#1019) ([`cd044e4`](https://github.com/JLRoper/agent-worktree-gui/commit/cd044e4b765ce1c618dd631879a7d3870606b969))

### Docs & tests

- docs: render the changelog - 848 releases ([`e371794`](https://github.com/JLRoper/agent-worktree-gui/commit/e371794d663df86cfbbac74fce22cf880947144e))

## v1.203.6 — 2026-11-29 · 3 commits

[`4ca76fc`](https://github.com/JLRoper/agent-worktree-gui/commit/4ca76fc4bcecf4db183e8bae1f97672a198695be) · [compare v1.203.5...v1.203.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.5...v1.203.6)

### Fixed

- fix: a live card no longer holds the test process past its last case (#1018) ([`4ca76fc`](https://github.com/JLRoper/agent-worktree-gui/commit/4ca76fc4bcecf4db183e8bae1f97672a198695be))

### Docs & tests

- docs: render the changelog - 847 releases ([`099d445`](https://github.com/JLRoper/agent-worktree-gui/commit/099d4454559fbd66f1369bf4f25da3ffc2f3ff02))
- docs: the row 783 page names what changed after its gate run (the fix for its own overstatement) ([`c28c37b`](https://github.com/JLRoper/agent-worktree-gui/commit/c28c37b3a95d688d0a1d2852766bbb6edeb39640))

## v1.203.5 — 2026-11-29 · 2 commits

[`d1a223d`](https://github.com/JLRoper/agent-worktree-gui/commit/d1a223d69d8f7b10776cb5ceb0f41ed7e4c51826) · [compare v1.203.3...v1.203.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.3...v1.203.5)

### Docs & tests

- docs: render the changelog - 846 releases ([`69efd7b`](https://github.com/JLRoper/agent-worktree-gui/commit/69efd7bbcdea9cac36424524bf5b37ae1c3a1172))

### Other

- An ephemeral run deletes its own session at the gateway when it settles (#1017) ([`d1a223d`](https://github.com/JLRoper/agent-worktree-gui/commit/d1a223d69d8f7b10776cb5ceb0f41ed7e4c51826))

## v1.203.3 — 2026-11-29 · 4 commits

[`1294385`](https://github.com/JLRoper/agent-worktree-gui/commit/1294385ad0d513848778618367c3673ce95ba709) · [compare v1.203.2...v1.203.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.2...v1.203.3)

### Fixed

- fix(spawn): refuse a row whose live run is under another thread ([`35ca662`](https://github.com/JLRoper/agent-worktree-gui/commit/35ca6626871b526e29ec81e7a951edbe62e2a001))
- fix(spawn): name the row check and match the title slug ([`b3b5532`](https://github.com/JLRoper/agent-worktree-gui/commit/b3b55323d7236cb1e5ab54073a9e996a547f7639))

### Docs & tests

- docs: render the changelog - 845 releases ([`bd31e19`](https://github.com/JLRoper/agent-worktree-gui/commit/bd31e1950a0c4ad111fb62cf0ae6730f8a5f1d4f))

### Other

- chore: 1.203.3 - the version this landing carries ([`1294385`](https://github.com/JLRoper/agent-worktree-gui/commit/1294385ad0d513848778618367c3673ce95ba709))

## v1.203.2 — 2026-11-29 · 3 commits

[`420b5c6`](https://github.com/JLRoper/agent-worktree-gui/commit/420b5c65f9aa1e2d51fc2d2a0e98b67753b4b291) · [compare v1.203.1...v1.203.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.1...v1.203.2)

### Docs & tests

- docs: render the changelog - 844 releases ([`52c3fd8`](https://github.com/JLRoper/agent-worktree-gui/commit/52c3fd8a1fc30a7f3a792cef3b8f1e21f47ed7c1))

### Other

- Land a row with one command: fetch, pick, bump, tag, push, PR, land:pr, read-back ([`2b515cd`](https://github.com/JLRoper/agent-worktree-gui/commit/2b515cd7f18463bbc03879bd2aa2dfc02a166b6f))
- chore: 1.203.2 - the version this landing carries ([`420b5c6`](https://github.com/JLRoper/agent-worktree-gui/commit/420b5c65f9aa1e2d51fc2d2a0e98b67753b4b291))

## v1.203.1 — 2026-11-29 · 5 commits

[`23f5450`](https://github.com/JLRoper/agent-worktree-gui/commit/23f54509c09fad04bd46506915b55ec7e68b4c1f) · [compare v1.203.0...v1.203.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.203.0...v1.203.1)

### Added

- feat: a project gate chip records its fast gate, verify list and full-suite policy ([`b923c3f`](https://github.com/JLRoper/agent-worktree-gui/commit/b923c3f7187e41b73e7ae7afadfbf9e3457a57d6))

### Docs & tests

- docs: render the changelog - 843 releases ([`a296270`](https://github.com/JLRoper/agent-worktree-gui/commit/a29627085fd61408ab322181bc4da2deb761fb4e))

### Other

- A refused push is not a push: only a clean completion sets pushedAt ([`b38fb77`](https://github.com/JLRoper/agent-worktree-gui/commit/b38fb774bdb8fb2e177405901f48e4643a1c578f))
- Say what the code does: pushedAt is set on a clean completion, not at the start ([`e56dbd3`](https://github.com/JLRoper/agent-worktree-gui/commit/e56dbd32e33f4ff2c865f9e42b8454ebafd92b56))
- chore: 1.203.1 - the version this landing carries ([`23f5450`](https://github.com/JLRoper/agent-worktree-gui/commit/23f54509c09fad04bd46506915b55ec7e68b4c1f))

## v1.203.0 — 2026-11-29 · 3 commits

[`836bc79`](https://github.com/JLRoper/agent-worktree-gui/commit/836bc797d84d0e8cc262af8217ca2d6a5eff1092) · [compare v1.202.26...v1.203.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.26...v1.203.0)

### Docs & tests

- docs: render the changelog - 842 releases ([`b227a00`](https://github.com/JLRoper/agent-worktree-gui/commit/b227a00b8f0b1ce53444aa102e5e862e26bd0123))

### Other

- A landing is time-boxed at 15 minutes: the watchdog flags an un-pushed landing and names land:one ([`ca7573b`](https://github.com/JLRoper/agent-worktree-gui/commit/ca7573b96bffb355779fcfa016f8d2fa023e30f6))
- chore: 1.203.0 - the version this landing carries ([`836bc79`](https://github.com/JLRoper/agent-worktree-gui/commit/836bc797d84d0e8cc262af8217ca2d6a5eff1092))

## v1.202.26 — 2026-11-29 · 2 commits

[`52c8004`](https://github.com/JLRoper/agent-worktree-gui/commit/52c80049a7a772393c521ae74b5f74637d72bc58) · [compare v1.202.25...v1.202.26](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.25...v1.202.26)

### Docs & tests

- docs: render the changelog - 841 releases ([`1700419`](https://github.com/JLRoper/agent-worktree-gui/commit/1700419ee230cfabe1e19c84debab63cb400d68b))

### Other

- wtgui/row 768 s gate work is finished on the 252c64 (#1012) ([`52c8004`](https://github.com/JLRoper/agent-worktree-gui/commit/52c80049a7a772393c521ae74b5f74637d72bc58))

## v1.202.25 — 2026-11-29 · 4 commits

[`fdced07`](https://github.com/JLRoper/agent-worktree-gui/commit/fdced073d24b231a48df5a76f7939d46e3141ba3) · [compare v1.202.24...v1.202.25](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.24...v1.202.25)

### Docs & tests

- docs: render the changelog - 840 releases ([`60706ab`](https://github.com/JLRoper/agent-worktree-gui/commit/60706ab4d72c429b59462e0b5261cab53972792e))

### Other

- Draw each thread line with its own run and state ([`4985d56`](https://github.com/JLRoper/agent-worktree-gui/commit/4985d56729a34b1d64c9ff1c11fc40e595b73299))
- Pin the two-thread row on a fixture and a real page ([`a46537c`](https://github.com/JLRoper/agent-worktree-gui/commit/a46537c5e1c4c40214c5057f1b98b421632f9b5b))
- chore: 1.202.25 - the version this landing carries ([`fdced07`](https://github.com/JLRoper/agent-worktree-gui/commit/fdced073d24b231a48df5a76f7939d46e3141ba3))

## v1.202.24 — 2026-11-29 · 4 commits

[`bbe64b1`](https://github.com/JLRoper/agent-worktree-gui/commit/bbe64b1b787d9ee25cc0abde70c6d3781739e11b) · [compare v1.202.23...v1.202.24](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.23...v1.202.24)

### Changed

- refactor(css): the Worktrees groups get their own sheet (surface 2 of 15) ([`b6b0c55`](https://github.com/JLRoper/agent-worktree-gui/commit/b6b0c55c68ba661c8ec0ec0141efa7b91258e526))

### Docs & tests

- docs: render the changelog - 839 releases ([`9067d48`](https://github.com/JLRoper/agent-worktree-gui/commit/9067d4834beeeea7be0948946d000e91ebbe2c27))
- docs(reports): the Worktrees groups' lift, measured and rendered ([`531eaed`](https://github.com/JLRoper/agent-worktree-gui/commit/531eaedc51826db4f2196c99536d12c29bd46293))

### Other

- chore: 1.202.24 - the version this landing carries ([`bbe64b1`](https://github.com/JLRoper/agent-worktree-gui/commit/bbe64b1b787d9ee25cc0abde70c6d3781739e11b))

## v1.202.23 — 2026-11-29 · 9 commits

[`d35b389`](https://github.com/JLRoper/agent-worktree-gui/commit/d35b38974f83151cfb4b1012032a8f025f376444) · [compare v1.202.22...v1.202.23](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.22...v1.202.23)

### Changed

- refactor(css): one block layer for the idiom blocks two or more sheets carried ([`34bf34d`](https://github.com/JLRoper/agent-worktree-gui/commit/34bf34d06e9037a637d18aa1aca0baf6952bfd02))

### Docs & tests

- docs: render the changelog - 838 releases ([`2068af2`](https://github.com/JLRoper/agent-worktree-gui/commit/2068af279c4b7030ea6807aba3ea2d64cb96db3b))
- test(css): the block layer's own proof - multiset, cascade pairs, A/B/A ([`29af47d`](https://github.com/JLRoper/agent-worktree-gui/commit/29af47daef9f7744c0f1583201983824930e754b))
- docs(reports): the block layer's evidence - 36 blocks, 0 missing, 0 extra ([`22ab0a6`](https://github.com/JLRoper/agent-worktree-gui/commit/22ab0a6110ab6458fea945617669c4923ed4266d))
- docs(reports): the cascade table names the sheet that wins after the move, not the one that won before ([`a0adba4`](https://github.com/JLRoper/agent-worktree-gui/commit/a0adba4a43cdd5b250c73498b051b13fbfc087f6))
- docs(reports): the census says why the shared fixture was not extended ([`07781ed`](https://github.com/JLRoper/agent-worktree-gui/commit/07781edd7d8a1988aaa802f583a1af013d6d00f1))
- test(css): the links fold's wide-card row is a recorded edit, not a lost rule ([`06c542d`](https://github.com/JLRoper/agent-worktree-gui/commit/06c542d7b51d9d8083d253bc042a1ebbe24d69d5))
- docs(reports): re-measure the block layer over #1004's pipeline sheet ([`55c680f`](https://github.com/JLRoper/agent-worktree-gui/commit/55c680fb2e2b1ac79ce7bc212db06b97204939b3))

### Other

- chore: 1.202.23 - the version this landing carries ([`d35b389`](https://github.com/JLRoper/agent-worktree-gui/commit/d35b38974f83151cfb4b1012032a8f025f376444))

## v1.202.22 — 2026-11-29 · 3 commits

[`3a5dbae`](https://github.com/JLRoper/agent-worktree-gui/commit/3a5dbae58e7448f9c239d36330ec7ae003cab82a) · [compare v1.202.20...v1.202.22](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.20...v1.202.22)

### Docs & tests

- docs: render the changelog - 837 releases ([`35d291b`](https://github.com/JLRoper/agent-worktree-gui/commit/35d291b186c8d78546d550a70783c56ee76195fa))
- test(assistant): bound the attachment-spawn turn and close its stub ([`37eaf67`](https://github.com/JLRoper/agent-worktree-gui/commit/37eaf67d743fffe0f606c1f55268e4c45ea7fa28))

### Other

- chore: 1.202.22 - the version this landing carries ([`3a5dbae`](https://github.com/JLRoper/agent-worktree-gui/commit/3a5dbae58e7448f9c239d36330ec7ae003cab82a))

## v1.202.20 — 2026-11-29 · 3 commits

[`8bb982c`](https://github.com/JLRoper/agent-worktree-gui/commit/8bb982cecffc8f32b474d942bca647d5b3564667) · [compare v1.202.19...v1.202.20](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.19...v1.202.20)

### Fixed

- fix(board): the assistant card is not drawn in #jobs ([`5029447`](https://github.com/JLRoper/agent-worktree-gui/commit/5029447922375fa934885fc470cbfd0e374eabc9))

### Docs & tests

- docs: render the changelog - 836 releases ([`e820c49`](https://github.com/JLRoper/agent-worktree-gui/commit/e820c491c0b9de234c0235f2a4059594ed524bb5))

### Other

- chore: 1.202.20 - the version this landing carries ([`8bb982c`](https://github.com/JLRoper/agent-worktree-gui/commit/8bb982cecffc8f32b474d942bca647d5b3564667))

## v1.202.19 — 2026-11-29 · 3 commits

[`e9cb718`](https://github.com/JLRoper/agent-worktree-gui/commit/e9cb7189d1d9010bc62405125c900ee3b91c3fab) · [compare v1.202.18...v1.202.19](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.18...v1.202.19)

### Performance

- perf(scan): the boot pass walks two projects at a time ([`4c94812`](https://github.com/JLRoper/agent-worktree-gui/commit/4c9481262741e4525c1f71c5a1b0a4f88bf62f72))

### Docs & tests

- docs: render the changelog - 835 releases ([`bd38ff1`](https://github.com/JLRoper/agent-worktree-gui/commit/bd38ff18a2ab092dc6ef41a9e12ab446abde3e69))

### Other

- chore: 1.202.19 - the version this landing carries ([`e9cb718`](https://github.com/JLRoper/agent-worktree-gui/commit/e9cb7189d1d9010bc62405125c900ee3b91c3fab))

## v1.202.18 — 2026-11-29 · 3 commits

[`4d3c803`](https://github.com/JLRoper/agent-worktree-gui/commit/4d3c8037029e79ba6597f8a9a5d7d7cd85a1b5e4) · [compare v1.202.16...v1.202.18](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.16...v1.202.18)

### Performance

- perf(scan): a background pass holds two rows at a time ([`358b95f`](https://github.com/JLRoper/agent-worktree-gui/commit/358b95f4124871fa108d456f9deabb5bf4fb2384))

### Docs & tests

- docs: render the changelog - 834 releases ([`f889d5c`](https://github.com/JLRoper/agent-worktree-gui/commit/f889d5cdd7b26d54d821f200d475839656392aed))

### Other

- chore: 1.202.18 - the version this landing carries ([`4d3c803`](https://github.com/JLRoper/agent-worktree-gui/commit/4d3c8037029e79ba6597f8a9a5d7d7cd85a1b5e4))

## v1.202.16 — 2026-11-29 · 2 commits

[`c76ac37`](https://github.com/JLRoper/agent-worktree-gui/commit/c76ac37930db4a223a2b3efac8b421b22d030e59) · [compare v1.202.15...v1.202.16](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.15...v1.202.16)

### Changed

- refactor(css): the pipeline window gets its own sheet (surface 1 of 15) (#1004) ([`c76ac37`](https://github.com/JLRoper/agent-worktree-gui/commit/c76ac37930db4a223a2b3efac8b421b22d030e59))

### Docs & tests

- docs: render the changelog - 833 releases ([`fa64b8e`](https://github.com/JLRoper/agent-worktree-gui/commit/fa64b8efa05643450e337ccb407f294fe78c8134))

## v1.202.15 — 2026-11-29 · 3 commits

[`1d66163`](https://github.com/JLRoper/agent-worktree-gui/commit/1d66163dba91638cdb561c936c3af1f268d22a32) · [compare v1.202.14...v1.202.15](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.14...v1.202.15)

### Docs & tests

- docs: render the changelog - 832 releases ([`28d810c`](https://github.com/JLRoper/agent-worktree-gui/commit/28d810cf6ddaacae6738e9e7f6fe2b1d01fcd50c))
- docs(reports): the TASK-749 two sentences are verified on main and its damaged tree is retired ([`956d597`](https://github.com/JLRoper/agent-worktree-gui/commit/956d5972be20b5ec3d01f2856acc6082443ad201))

### Other

- chore: 1.202.15 - the version this landing carries ([`1d66163`](https://github.com/JLRoper/agent-worktree-gui/commit/1d66163dba91638cdb561c936c3af1f268d22a32))

## v1.202.14 — 2026-11-29 · 2 commits

[`36b9d53`](https://github.com/JLRoper/agent-worktree-gui/commit/36b9d53d606e296c6c83c37a1fe86a26d785dcd8) · [compare v1.202.13...v1.202.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.13...v1.202.14)

### Docs & tests

- docs: render the changelog - 831 releases ([`3108651`](https://github.com/JLRoper/agent-worktree-gui/commit/31086519f69109802c1109a2836a939ecbf73f49))
- docs(reports): the batched gate's four times, each run alone (#1002) ([`36b9d53`](https://github.com/JLRoper/agent-worktree-gui/commit/36b9d53d606e296c6c83c37a1fe86a26d785dcd8))

## v1.202.13 — 2026-11-29 · 2 commits

[`3563b9b`](https://github.com/JLRoper/agent-worktree-gui/commit/3563b9b6df1a3ed3854869fbc17668df864fd559) · [compare v1.202.12...v1.202.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.12...v1.202.13)

### Fixed

- fix(test): reap a dead sandbox's own directory too ([`c1b1dc8`](https://github.com/JLRoper/agent-worktree-gui/commit/c1b1dc8213260879981f082f9ec2055243b1918d))

### Other

- chore: 1.202.13 - the version this landing carries ([`3563b9b`](https://github.com/JLRoper/agent-worktree-gui/commit/3563b9b6df1a3ed3854869fbc17668df864fd559))

## v1.202.12 — 2026-11-29 · 1 commit

[`e6216e6`](https://github.com/JLRoper/agent-worktree-gui/commit/e6216e66ff93643a103c035f7d5cebde17cb7118) · [compare v1.202.11...v1.202.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.11...v1.202.12)

### Added

- feat(kind): backfill a pre-rule tree's record only where a row states its kind (#1000) ([`e6216e6`](https://github.com/JLRoper/agent-worktree-gui/commit/e6216e66ff93643a103c035f7d5cebde17cb7118))

## v1.202.11 — 2026-11-29 · 2 commits

[`3b38684`](https://github.com/JLRoper/agent-worktree-gui/commit/3b3868453e652bd8082dd340b769b2b60f61433d) · [compare v1.202.10...v1.202.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.10...v1.202.11)

### Added

- feat(test): the suite runs as four bounded batches, and each is its own gate (#999) ([`3b38684`](https://github.com/JLRoper/agent-worktree-gui/commit/3b3868453e652bd8082dd340b769b2b60f61433d))

### Docs & tests

- docs: render the changelog - 828 releases ([`02c531b`](https://github.com/JLRoper/agent-worktree-gui/commit/02c531b23c81d13a6a99aceee04812110e9f6953))

## v1.202.10 — 2026-11-29 · 1 commit

[`06c2f31`](https://github.com/JLRoper/agent-worktree-gui/commit/06c2f31b8f4ccbbcdd9c28b710668547bd6f7ec9) · [compare v1.202.9...v1.202.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.9...v1.202.10)

### Docs & tests

- docs: render the changelog for 1.202.4 through 1.202.9 (#998) ([`06c2f31`](https://github.com/JLRoper/agent-worktree-gui/commit/06c2f31b8f4ccbbcdd9c28b710668547bd6f7ec9))

## v1.202.9 — 2026-11-29 · 1 commit

[`01e1857`](https://github.com/JLRoper/agent-worktree-gui/commit/01e1857af2794da116fd080b50bd06e3bbc906ba) · [compare v1.202.8...v1.202.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.8...v1.202.9)

### Docs & tests

- docs(reports): the worktree cleanup page's release state - PR #993 and v1.202.5 (#997) ([`01e1857`](https://github.com/JLRoper/agent-worktree-gui/commit/01e1857af2794da116fd080b50bd06e3bbc906ba))

## v1.202.8 — 2026-11-29 · 1 commit

[`f8c8c7e`](https://github.com/JLRoper/agent-worktree-gui/commit/f8c8c7eb5f13c65e73f47e7ec3eaaea99a4cc28e) · [compare v1.202.7...v1.202.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.7...v1.202.8)

### Docs & tests

- docs(reports): row 736 - the splits page re-measured after #994 landed (1.202.8) (#996) ([`f8c8c7e`](https://github.com/JLRoper/agent-worktree-gui/commit/f8c8c7eb5f13c65e73f47e7ec3eaaea99a4cc28e))

## v1.202.7 — 2026-11-29 · 2 commits

[`790976d`](https://github.com/JLRoper/agent-worktree-gui/commit/790976dadbc94b59e933f27930d45044ca822d5a) · [compare v1.202.6...v1.202.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.6...v1.202.7)

### Docs & tests

- docs(reports): the port page's own arithmetic - 718 removed and 43 added in lib/jobs.js, net 675 ([`c389fa7`](https://github.com/JLRoper/agent-worktree-gui/commit/c389fa7c27f90e2844a38cd83b14e73c771b1007))

### Other

- wtgui/land one report page f46ccf (#995) ([`790976d`](https://github.com/JLRoper/agent-worktree-gui/commit/790976dadbc94b59e933f27930d45044ca822d5a))

## v1.202.6 — 2026-11-29 · 1 commit

[`182424c`](https://github.com/JLRoper/agent-worktree-gui/commit/182424cd955621af2a3762ad79e2f2dfa5e497f0) · [compare v1.202.5...v1.202.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.5...v1.202.6)

### Changed

- refactor(panel): port row 644's job extractions onto main - 10 cuts, lib/jobs.js 7,285 to 6,610 (#994) ([`182424c`](https://github.com/JLRoper/agent-worktree-gui/commit/182424cd955621af2a3762ad79e2f2dfa5e497f0))

## v1.202.5 — 2026-11-29 · 1 commit

[`c22676e`](https://github.com/JLRoper/agent-worktree-gui/commit/c22676e7ecf95b14dc27f2f0b1a7e2bd6caa9083) · [compare v1.202.4...v1.202.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.4...v1.202.5)

### Docs & tests

- docs(reports): worktree cleanup release - 44 trees released against merged PRs, 138 survivors with reasons (row 741) (#993) ([`c22676e`](https://github.com/JLRoper/agent-worktree-gui/commit/c22676e7ecf95b14dc27f2f0b1a7e2bd6caa9083))

## v1.202.4 — 2026-11-29 · 2 commits

[`788f753`](https://github.com/JLRoper/agent-worktree-gui/commit/788f753be4370d81f57eb223a9b57beaa4426bfa) · [compare v1.202.3...v1.202.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.3...v1.202.4)

### Docs & tests

- docs: render the changelog - 821 releases ([`e5f3ffb`](https://github.com/JLRoper/agent-worktree-gui/commit/e5f3ffb5f89890493c9885364b3bdccd1ed4ea55))
- docs(hosts): the release tag a landing writes, and the cancelled landing that leaves one (row 745) (#992) ([`788f753`](https://github.com/JLRoper/agent-worktree-gui/commit/788f753be4370d81f57eb223a9b57beaa4426bfa))

## v1.202.3 — 2026-11-29 · 1 commit

[`bd8769b`](https://github.com/JLRoper/agent-worktree-gui/commit/bd8769b00698b3bb585b3e2994be2cc721c6aaf4) · [compare v1.202.2...v1.202.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.2...v1.202.3)

### Fixed

- fix(charter): row 739 - one append writes one entry, so a capped charter stays saveable (#991) ([`bd8769b`](https://github.com/JLRoper/agent-worktree-gui/commit/bd8769b00698b3bb585b3e2994be2cc721c6aaf4))

## v1.202.2 — 2026-11-29 · 1 commit

[`40c43f3`](https://github.com/JLRoper/agent-worktree-gui/commit/40c43f30b275e07b648e281d67198d8a00e0f1f6) · [compare v1.202.3...v1.202.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.3...v1.202.2)

### Other

- TASK-743: closed queue rows go to queue-archive.json instead of being dropped at the 200-row cap (#990) ([`40c43f3`](https://github.com/JLRoper/agent-worktree-gui/commit/40c43f30b275e07b648e281d67198d8a00e0f1f6))

## v1.202.1 — 2026-11-29 · 6 commits

[`f2e3724`](https://github.com/JLRoper/agent-worktree-gui/commit/f2e372485442d09828c441ebc913821d65dcc1b5) · [compare v1.202.0...v1.202.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.202.0...v1.202.1)

### Added

- feat(initiatives): a foldable Links section on every initiative, with a required kind ([`1477b8b`](https://github.com/JLRoper/agent-worktree-gui/commit/1477b8bd11806abdc7d31b7deeb7418b607506cb))

### Docs & tests

- docs(kinds): the report's landing section at the rebased base, 1.202.0 over 7ce140f8 ([`5858540`](https://github.com/JLRoper/agent-worktree-gui/commit/58585400abbcc45be52cd7a8fc0eb2f777ad21b3))
- docs: render the changelog - 818 releases ([`6df4ca3`](https://github.com/JLRoper/agent-worktree-gui/commit/6df4ca3387a34b07b2b61a8ddebaedb6ed7d5bb2))
- test(links): use a portable file: url in the refusal cases ([`747fc88`](https://github.com/JLRoper/agent-worktree-gui/commit/747fc88971e680509893a5d940925a8f78d658ee))
- test(links): re-pin the style sheets and the fold selector the new section extends ([`a514210`](https://github.com/JLRoper/agent-worktree-gui/commit/a51421005ceb246b884be0f87c061ffead7c8ebb))

### Other

- chore: 1.202.1 - the version this landing carries ([`f2e3724`](https://github.com/JLRoper/agent-worktree-gui/commit/f2e372485442d09828c441ebc913821d65dcc1b5))

## v1.202.0 — 2026-11-29 · 2 commits

[`a3b5079`](https://github.com/JLRoper/agent-worktree-gui/commit/a3b50799bada63baed4b11a3e6eabac1d50b5947) · [compare v1.201.14...v1.202.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.14...v1.202.0)

### Added

- feat(kinds): the assistant's SPAWN cut writes the branch-kind record too ([`7436aac`](https://github.com/JLRoper/agent-worktree-gui/commit/7436aac01e0b9aad14398f51d354aca0f1888fc1))

### Other

- chore: 1.202.0 - the version this landing carries ([`a3b5079`](https://github.com/JLRoper/agent-worktree-gui/commit/a3b50799bada63baed4b11a3e6eabac1d50b5947))

## v1.201.14 — 2026-11-29 · 2 commits

[`7ce140f`](https://github.com/JLRoper/agent-worktree-gui/commit/7ce140f8ca96cd0d59901a417d218637653b04ab) · [compare v1.201.13...v1.201.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.13...v1.201.14)

### Fixed

- fix(row 733): two machine-shaped reds, and the reload that answered a stale pass (#987) ([`7ce140f`](https://github.com/JLRoper/agent-worktree-gui/commit/7ce140f8ca96cd0d59901a417d218637653b04ab))

### Docs & tests

- docs: render the changelog - 816 releases ([`1d61e81`](https://github.com/JLRoper/agent-worktree-gui/commit/1d61e81935b5d9fda00973f31aaa084eb8678d36))

## v1.201.13 — 2026-11-29 · 3 commits

[`ef7aa23`](https://github.com/JLRoper/agent-worktree-gui/commit/ef7aa236281c8f0cb77c019e1999d4612ceb6b17) · [compare v1.201.12...v1.201.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.12...v1.201.13)

### Performance

- perf(initiatives): one queue context per answer ([`08c7ae5`](https://github.com/JLRoper/agent-worktree-gui/commit/08c7ae5e3e837f84c2c15b495f8b712cda451a52))

### Docs & tests

- docs: render the changelog - 815 releases ([`8e8e66a`](https://github.com/JLRoper/agent-worktree-gui/commit/8e8e66af44afca710a2db1152d27b5b80a2bce8c))

### Other

- chore: 1.201.13 - the version this landing carries ([`ef7aa23`](https://github.com/JLRoper/agent-worktree-gui/commit/ef7aa236281c8f0cb77c019e1999d4612ceb6b17))

## v1.201.12 — 2026-11-29 · 3 commits

[`2bdf31d`](https://github.com/JLRoper/agent-worktree-gui/commit/2bdf31dc00df6d3360ba08566865dd23649147ac) · [compare v1.201.11...v1.201.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.11...v1.201.12)

### Performance

- perf(collisions): one fold for the history and its counts ([`91f05fc`](https://github.com/JLRoper/agent-worktree-gui/commit/91f05fc04427115d51b0f133f9f308e4b1f3deb7))

### Docs & tests

- docs: render the changelog - 814 releases ([`408a545`](https://github.com/JLRoper/agent-worktree-gui/commit/408a54514c1a63f81acc18c2eac0321b4f391ded))

### Other

- chore: 1.201.12 - the version this landing carries ([`2bdf31d`](https://github.com/JLRoper/agent-worktree-gui/commit/2bdf31dc00df6d3360ba08566865dd23649147ac))

## v1.201.11 — 2026-11-29 · 3 commits

[`4959224`](https://github.com/JLRoper/agent-worktree-gui/commit/495922483d6996fafde9d486f0069406f1b95d41) · [compare v1.201.9...v1.201.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.9...v1.201.11)

### Fixed

- fix(test): a hung file times out, and the ring keeps app warnings ([`7fe6e59`](https://github.com/JLRoper/agent-worktree-gui/commit/7fe6e59324352293bfdafc88812b1c5f5acbe15d))

### Docs & tests

- docs: render the changelog - 813 releases ([`8492590`](https://github.com/JLRoper/agent-worktree-gui/commit/84925900e626e079e32e6d20ed082769c17470a0))

### Other

- chore: 1.201.11 - the version this landing carries ([`4959224`](https://github.com/JLRoper/agent-worktree-gui/commit/495922483d6996fafde9d486f0069406f1b95d41))

## v1.201.9 — 2026-11-29 · 3 commits

[`5f4fe1b`](https://github.com/JLRoper/agent-worktree-gui/commit/5f4fe1b7461141dca4a33cd37ee5d7cf977372d6) · [compare v1.201.8...v1.201.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.8...v1.201.9)

### Docs & tests

- docs: render the changelog - 812 releases ([`71a1bda`](https://github.com/JLRoper/agent-worktree-gui/commit/71a1bda5032f3f2d7854fc295ba058ec18fed859))
- docs(reports): track four originals and drop thirteen stale pages ([`14d5424`](https://github.com/JLRoper/agent-worktree-gui/commit/14d54243f9a8f62bd85f1f2406ea2c31ebd0ac1c))

### Other

- chore: 1.201.9 - the version this landing carries ([`5f4fe1b`](https://github.com/JLRoper/agent-worktree-gui/commit/5f4fe1b7461141dca4a33cd37ee5d7cf977372d6))

## v1.201.8 — 2026-11-29 · 3 commits

[`ec15087`](https://github.com/JLRoper/agent-worktree-gui/commit/ec15087428841daa4fe5194c3ef4773e2b994ff0) · [compare v1.201.5...v1.201.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.5...v1.201.8)

### Performance

- perf(store): the card reads leave the HTTP loop ([`2cc4410`](https://github.com/JLRoper/agent-worktree-gui/commit/2cc441087f6e10ac09e1a1aebfcfe2fb614b7a22))

### Docs & tests

- docs: render the changelog - 811 releases ([`ae12741`](https://github.com/JLRoper/agent-worktree-gui/commit/ae12741499d20c8e79f2595da77dde6c97f2c350))

### Other

- chore: 1.201.8 - the version this landing carries ([`ec15087`](https://github.com/JLRoper/agent-worktree-gui/commit/ec15087428841daa4fe5194c3ef4773e2b994ff0))

## v1.201.5 — 2026-11-29 · 6 commits

[`5ae3229`](https://github.com/JLRoper/agent-worktree-gui/commit/5ae3229ccf498a55745ba7b7a73120a723ed0d76) · [compare v1.201.4...v1.201.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.4...v1.201.5)

### Docs & tests

- docs: render the changelog - 810 releases ([`aab9a31`](https://github.com/JLRoper/agent-worktree-gui/commit/aab9a3109e04483e3031b17f5aa31e336dc16cbc))
- docs: PR 977 was landed before this run, and the 11-11 cleanup page is untracked ([`365709b`](https://github.com/JLRoper/agent-worktree-gui/commit/365709b3df15c9e62dacb523e35c418660d1021b))
- docs: note the version bump this landing carries ([`f04f217`](https://github.com/JLRoper/agent-worktree-gui/commit/f04f2179b29d122e64994cedc2c7e58e6ba253b5))
- docs: take the machine path out of the report ([`7cba193`](https://github.com/JLRoper/agent-worktree-gui/commit/7cba193a1ea8836daa72709dccac562b85291e58))
- docs: the report names the version this landing carries ([`41149b1`](https://github.com/JLRoper/agent-worktree-gui/commit/41149b18ea29b23f86957c867f5ce21e7e964fef))

### Other

- chore: 1.201.5 - the version this landing carries ([`5ae3229`](https://github.com/JLRoper/agent-worktree-gui/commit/5ae3229ccf498a55745ba7b7a73120a723ed0d76))

## v1.201.4 — 2026-11-29 · 4 commits

[`4446df9`](https://github.com/JLRoper/agent-worktree-gui/commit/4446df91926168dbf487d05956efc2c9a1d087a6) · [compare v1.201.3...v1.201.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.3...v1.201.4)

### Docs & tests

- test(gate): allowlist the reap test's Windows command-line fixture ([`252798c`](https://github.com/JLRoper/agent-worktree-gui/commit/252798c72809a742cbaf8c1bff88e3ae16bcdcc6))
- docs: render the changelog - 809 releases ([`5026607`](https://github.com/JLRoper/agent-worktree-gui/commit/5026607c84388d43c241d3fe5644ff201bfa534a))

### Other

- Prove the rewritten-branch tree held nothing before removing it ([`4124002`](https://github.com/JLRoper/agent-worktree-gui/commit/412400254cf93627f63bfe688000ee2e827ff11c))
- chore: 1.201.4 - the version this landing carries ([`4446df9`](https://github.com/JLRoper/agent-worktree-gui/commit/4446df91926168dbf487d05956efc2c9a1d087a6))

## v1.201.3 — 2026-11-29 · 3 commits

[`d205a2e`](https://github.com/JLRoper/agent-worktree-gui/commit/d205a2ee252d3cc322a8f449790757df8d41e8f0) · [compare v1.201.0...v1.201.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.201.0...v1.201.3)

### Fixed

- fix(panel): refuse a second turn on one assistant thread at the door ([`e182edf`](https://github.com/JLRoper/agent-worktree-gui/commit/e182edff296db423c426875bc67d081746c80475))

### Docs & tests

- docs: render the changelog - 808 releases ([`eb8e6da`](https://github.com/JLRoper/agent-worktree-gui/commit/eb8e6da61538f9ea34cc019bbdf81c656a569b67))

### Other

- chore: 1.201.3 - the version this landing carries ([`d205a2e`](https://github.com/JLRoper/agent-worktree-gui/commit/d205a2ee252d3cc322a8f449790757df8d41e8f0))

## v1.201.0 — 2026-11-29 · 3 commits

[`c4edbc3`](https://github.com/JLRoper/agent-worktree-gui/commit/c4edbc301bb393107fc4824f55accc6db7e7c212) · [compare v1.199.13...v1.201.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.13...v1.201.0)

### Fixed

- fix(panel): the scratch row and the panels a killed run leaves ([`dbc6154`](https://github.com/JLRoper/agent-worktree-gui/commit/dbc615442010294b0096f665bc66832d875b786a))

### Docs & tests

- docs: render the changelog - 807 releases ([`725f7db`](https://github.com/JLRoper/agent-worktree-gui/commit/725f7dbe178e59253dd87b640e4343ecb4161969))

### Other

- chore: 1.201.0 - the version this landing carries ([`c4edbc3`](https://github.com/JLRoper/agent-worktree-gui/commit/c4edbc301bb393107fc4824f55accc6db7e7c212))

## v1.199.13 — 2026-11-29 · 4 commits

[`3f15f23`](https://github.com/JLRoper/agent-worktree-gui/commit/3f15f2348059f555859608cb5a5b37aa9caf58f8) · [compare v1.199.12...v1.199.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.12...v1.199.13)

### Docs & tests

- docs: row 697 - both branches are on origin and both already merged (1.199.12) ([`644adf0`](https://github.com/JLRoper/agent-worktree-gui/commit/644adf0401b17c30ed5c1a53f947764e32c6fcb9))
- docs: render the changelog - 806 releases ([`8420538`](https://github.com/JLRoper/agent-worktree-gui/commit/84205386549e7c8ee5111734d74032bd5d83796e))

### Other

- Triage three paths reds and pin the junction guard to git 2.56.1 ([`5a69f4d`](https://github.com/JLRoper/agent-worktree-gui/commit/5a69f4dc79b3f0601353a2f1bd2b6623167f98e3))
- chore: 1.199.13 - the version this landing carries ([`3f15f23`](https://github.com/JLRoper/agent-worktree-gui/commit/3f15f2348059f555859608cb5a5b37aa9caf58f8))

## v1.199.12 — 2026-11-29 · 4 commits

[`05a2e3b`](https://github.com/JLRoper/agent-worktree-gui/commit/05a2e3bc46cd342dbe007b60786bc62899533dba) · [compare v1.199.11...v1.199.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.11...v1.199.12)

### Fixed

- fix: the shape scan judges pages, not generated data ([`c912ec8`](https://github.com/JLRoper/agent-worktree-gui/commit/c912ec8711a0a0c28b338d2d3410d170473a9bf9))

### Docs & tests

- docs: render the changelog - 805 releases ([`d5d727c`](https://github.com/JLRoper/agent-worktree-gui/commit/d5d727ce2b129f3393503fbb3951bd696317fd34))
- docs: the shape gate's judgement, before and after, in one page ([`8dc46de`](https://github.com/JLRoper/agent-worktree-gui/commit/8dc46de8023bf8b1d9e0c866bcc416596cc6478f))

### Other

- chore: 1.199.12 - the version this landing carries ([`05a2e3b`](https://github.com/JLRoper/agent-worktree-gui/commit/05a2e3bc46cd342dbe007b60786bc62899533dba))

## v1.199.11 — 2026-11-29 · 6 commits

[`db43fb1`](https://github.com/JLRoper/agent-worktree-gui/commit/db43fb1061958b6506d9d4e8d8b8a0b826293f1f) · [compare v1.199.10...v1.199.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.10...v1.199.11)

### Docs & tests

- docs: render the changelog - 804 releases ([`b2e0a61`](https://github.com/JLRoper/agent-worktree-gui/commit/b2e0a614351b775f300318707c146edaeea55d70))
- docs: prove three stale trees held nothing of their own before removing them ([`0371fe1`](https://github.com/JLRoper/agent-worktree-gui/commit/0371fe1202f1d373dde0b0a3ef5bcc5fe7e3dfa5))
- docs: drop machine-specific paths from the stale release page ([`541f2e9`](https://github.com/JLRoper/agent-worktree-gui/commit/541f2e947ddf28826888883a99af6cd81cf877fe))
- docs: restore the command block the path edit had flattened ([`c54e06c`](https://github.com/JLRoper/agent-worktree-gui/commit/c54e06c0bbdd4a169cc28a30d99cf60e11117c6d))
- docs: name the one test the release ran and what it answered ([`73e5ae2`](https://github.com/JLRoper/agent-worktree-gui/commit/73e5ae24b69d16ca42e41c2aacc713fec1bf9804))

### Other

- chore: 1.199.11 - the version this landing carries ([`db43fb1`](https://github.com/JLRoper/agent-worktree-gui/commit/db43fb1061958b6506d9d4e8d8b8a0b826293f1f))

## v1.199.10 — 2026-11-29 · 3 commits

[`517ee67`](https://github.com/JLRoper/agent-worktree-gui/commit/517ee67785cdfd8c49b0a01f75c8fe454cfcbc11) · [compare v1.199.8...v1.199.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.8...v1.199.10)

### Fixed

- fix: the bisect page says scratch, and the allow list drops both entries ([`42c84b2`](https://github.com/JLRoper/agent-worktree-gui/commit/42c84b2bcbe5ec5e81638ce86c4a3b02b522225a))

### Docs & tests

- docs: render the changelog - 803 releases ([`b1cc4c6`](https://github.com/JLRoper/agent-worktree-gui/commit/b1cc4c66f4c59fa168f0657bfa3ff2fedbfd4cc8))

### Other

- chore: 1.199.10 - the version this landing carries ([`517ee67`](https://github.com/JLRoper/agent-worktree-gui/commit/517ee67785cdfd8c49b0a01f75c8fe454cfcbc11))

## v1.199.8 — 2026-11-28 · 8 commits

[`ae7b610`](https://github.com/JLRoper/agent-worktree-gui/commit/ae7b61079986b321885e0e32b0b0b8f28e3ebc98) · [compare v1.199.7...v1.199.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.7...v1.199.8)

### Docs & tests

- docs: render the changelog - 802 releases ([`0ec7446`](https://github.com/JLRoper/agent-worktree-gui/commit/0ec7446df75a175e9d74fa757105b56a2678db59))
- docs: the six red files, what each was and what is left ([`3ce00cc`](https://github.com/JLRoper/agent-worktree-gui/commit/3ce00ccbfd4e00d35c2e44cce5ce4233bf6e3ea0))

### Other

- css split: re-pin the rule multiset after five rules landed unpinned ([`c1fc0d9`](https://github.com/JLRoper/agent-worktree-gui/commit/c1fc0d94c9e99061f66ab7072c34dbc916a8d964))
- initiatives: answer the map and the board under the level they were read at ([`fefe5d6`](https://github.com/JLRoper/agent-worktree-gui/commit/fefe5d686841328d42686787b1486c7fb5226b7a))
- job settle: prime the board read, not the jobs read ([`4eafde4`](https://github.com/JLRoper/agent-worktree-gui/commit/4eafde46960206aa085933bb0f1c76d0e98df56c))
- gateway permissions: do not require the checkout's gitignored config.json ([`27323c1`](https://github.com/JLRoper/agent-worktree-gui/commit/27323c1bfed4c5466209d5beec0ab5235b2046bd))
- queue reattach: wait for the full snapshot before reading its jobs pane ([`9573aeb`](https://github.com/JLRoper/agent-worktree-gui/commit/9573aebb9cb83cf5d194c02c8b8ae957d31208f2))
- chore: 1.199.8 - the version this landing carries ([`ae7b610`](https://github.com/JLRoper/agent-worktree-gui/commit/ae7b61079986b321885e0e32b0b0b8f28e3ebc98))

## v1.199.7 — 2026-11-28 · 3 commits

[`ee7e864`](https://github.com/JLRoper/agent-worktree-gui/commit/ee7e8646645903b7d38695c7d59a79cee7b3b98c) · [compare v1.199.6...v1.199.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.6...v1.199.7)

### Docs & tests

- docs: render the changelog - 801 releases ([`42f4d6a`](https://github.com/JLRoper/agent-worktree-gui/commit/42f4d6aa6098a408de1663aef80b277fe73eaf59))
- docs: add long path unblock evidence report for sales-territory-poc ([`f95e7d0`](https://github.com/JLRoper/agent-worktree-gui/commit/f95e7d080aa2bc0a023b7f2e5e749810dc0c745f))

### Other

- chore: 1.199.7 - the version this landing carries ([`ee7e864`](https://github.com/JLRoper/agent-worktree-gui/commit/ee7e8646645903b7d38695c7d59a79cee7b3b98c))

## v1.199.6 — 2026-11-28 · 3 commits

[`d7f880e`](https://github.com/JLRoper/agent-worktree-gui/commit/d7f880e39b935179668c04b66c12ddb8d80d1646) · [compare v1.199.5...v1.199.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.5...v1.199.6)

### Docs & tests

- docs: render the changelog - 800 releases ([`aa0481f`](https://github.com/JLRoper/agent-worktree-gui/commit/aa0481f670ba5023d020d8209007190fc50ddf0b))
- docs: the worktree sweep's proof page, 23 trees removed and 120 kept with a reason each ([`cd16b7d`](https://github.com/JLRoper/agent-worktree-gui/commit/cd16b7da69e9c68e8be686de1bb507806e1b65bb))

### Other

- chore: 1.199.6 - the version this landing carries ([`d7f880e`](https://github.com/JLRoper/agent-worktree-gui/commit/d7f880e39b935179668c04b66c12ddb8d80d1646))

## v1.199.5 — 2026-11-28 · 2 commits

[`597f84c`](https://github.com/JLRoper/agent-worktree-gui/commit/597f84c7b022c8293b5ac1b0ff94ab96e5166368) · [compare v1.199.4...v1.199.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.4...v1.199.5)

### Docs & tests

- docs: render the changelog - 799 releases ([`83bb6f7`](https://github.com/JLRoper/agent-worktree-gui/commit/83bb6f77d12e224f194609a7ca21c1fe66d435f5))
- docs: release log - two trees already gone, the stale pre-rebase tree removed, 1.199.5 ([`597f84c`](https://github.com/JLRoper/agent-worktree-gui/commit/597f84c7b022c8293b5ac1b0ff94ab96e5166368))

## v1.199.4 — 2026-11-28 · 5 commits

[`d5722a1`](https://github.com/JLRoper/agent-worktree-gui/commit/d5722a12f72656c769babe561947d17158753b79) · [compare v1.199.3...v1.199.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.3...v1.199.4)

### Docs & tests

- docs: render the changelog - 798 releases ([`cccfb20`](https://github.com/JLRoper/agent-worktree-gui/commit/cccfb201c95468b71d31a049b438d65692982b38))
- docs: the 403 bisect report, five rungs read twice and nothing fired ([`f1a3288`](https://github.com/JLRoper/agent-worktree-gui/commit/f1a328850b287656136ce9773a6a69cbd591fa57))
- docs: describe the bisect log's place instead of naming one machine's folder ([`f3d3452`](https://github.com/JLRoper/agent-worktree-gui/commit/f3d3452a88fc412956759f1d1ba048b62ea5be57))

### Other

- chore: allow the bisect page's scratch paths, which record where the run measured ([`34d27f2`](https://github.com/JLRoper/agent-worktree-gui/commit/34d27f29316db3682db7f85be7d1b974b7d06277))
- chore: 1.199.4 - the version this landing carries ([`d5722a1`](https://github.com/JLRoper/agent-worktree-gui/commit/d5722a12f72656c769babe561947d17158753b79))

## v1.199.3 — 2026-11-28 · 4 commits

[`b5289f1`](https://github.com/JLRoper/agent-worktree-gui/commit/b5289f1832b48e36aa1d07b483c67ce4683bd091) · [compare v1.199.2...v1.199.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.2...v1.199.3)

### Docs & tests

- docs: render the changelog - 797 releases ([`d1265e6`](https://github.com/JLRoper/agent-worktree-gui/commit/d1265e64d8d09265110fc8cbb79cd7d3c13a0683))
- docs: row 547 - the 403 is neither argument size nor credential text ([`8489bef`](https://github.com/JLRoper/agent-worktree-gui/commit/8489befad9ccd84d274fd298c93263b592ea1bfe))

### Other

- Scope a TO-started run's permission record by its tree and owner ([`dbe2405`](https://github.com/JLRoper/agent-worktree-gui/commit/dbe24058639637e5f07e4e202ab05585ffa1f723))
- chore: 1.199.3 - the version this landing carries ([`b5289f1`](https://github.com/JLRoper/agent-worktree-gui/commit/b5289f1832b48e36aa1d07b483c67ce4683bd091))

## v1.199.2 — 2026-11-28 · 3 commits

[`23fda6e`](https://github.com/JLRoper/agent-worktree-gui/commit/23fda6ec0fdfe2ba31ae0446adbd7a27705683bf) · [compare v1.199.1...v1.199.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.1...v1.199.2)

### Docs & tests

- docs: render the changelog - 796 releases ([`b346d4f`](https://github.com/JLRoper/agent-worktree-gui/commit/b346d4f38bdfb009a06e557de027d35de6eb6577))
- docs: initiatives-and-waves - the two lists, the id hazard, the member key and a carding example ([`4f1b5cd`](https://github.com/JLRoper/agent-worktree-gui/commit/4f1b5cdf8e0db570da0a77154668738ea500c62d))
- docs: AGENTS.md - the eight rules with their API calls, and the 1.199.2 bump ([`23fda6e`](https://github.com/JLRoper/agent-worktree-gui/commit/23fda6ec0fdfe2ba31ae0446adbd7a27705683bf))

## v1.199.1 — 2026-11-28 · 3 commits

[`3bfd9ac`](https://github.com/JLRoper/agent-worktree-gui/commit/3bfd9ac8cff379299ba4d6b99a7f92af549691bc) · [compare v1.199.0...v1.199.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.199.0...v1.199.1)

### Docs & tests

- docs: render the changelog - 795 releases ([`1544ede`](https://github.com/JLRoper/agent-worktree-gui/commit/1544ede26f982e155c083b222bfcbc431420cc67))
- test(maintenance): one named TEST_TOKEN constant, no credential-shaped fixture literal ([`a64a280`](https://github.com/JLRoper/agent-worktree-gui/commit/a64a2805e7ff1567dc37f827cc3dd0e52ba329b2))

### Other

- chore: 1.199.1 - the version this landing carries ([`3bfd9ac`](https://github.com/JLRoper/agent-worktree-gui/commit/3bfd9ac8cff379299ba4d6b99a7f92af549691bc))

## v1.199.0 — 2026-11-28 · 3 commits

[`7626733`](https://github.com/JLRoper/agent-worktree-gui/commit/7626733bd9ed018541134fd97bc311f0cee7b831) · [compare v1.198.0...v1.199.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.198.0...v1.199.0)

### Added

- feat(client): a page's last words survive the tab ([`a9cdb52`](https://github.com/JLRoper/agent-worktree-gui/commit/a9cdb5253c913448b4eb34a45b04c20343b7cfa8))

### Docs & tests

- docs: render the changelog - 794 releases ([`9c07206`](https://github.com/JLRoper/agent-worktree-gui/commit/9c072063cec5b2b6b0df7bb3cbdcf8bbb2fe7905))

### Other

- chore: 1.199.0 - the version this landing carries ([`7626733`](https://github.com/JLRoper/agent-worktree-gui/commit/7626733bd9ed018541134fd97bc311f0cee7b831))

## v1.198.0 — 2026-11-28 · 3 commits

[`a98fe59`](https://github.com/JLRoper/agent-worktree-gui/commit/a98fe59bd2ab590b9a2141d4464d8d0c166c6297) · [compare v1.197.8...v1.198.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.8...v1.198.0)

### Added

- feat(scheduler): traffic-aware yielding for heavy scans and scan applies ([`f8e372f`](https://github.com/JLRoper/agent-worktree-gui/commit/f8e372fb33bff7ab1b7842120764e20028557a53))

### Docs & tests

- docs: render the changelog - 793 releases ([`b7f880f`](https://github.com/JLRoper/agent-worktree-gui/commit/b7f880f363c537fb04af0753cf4e3aec712392ec))

### Other

- chore: 1.198.0 - the version this landing carries ([`a98fe59`](https://github.com/JLRoper/agent-worktree-gui/commit/a98fe59bd2ab590b9a2141d4464d8d0c166c6297))

## v1.197.8 — 2026-11-28 · 2 commits

[`163bfaa`](https://github.com/JLRoper/agent-worktree-gui/commit/163bfaab0662d2e93316cd340455b6c56c46b0b7) · [compare v1.197.7...v1.197.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.7...v1.197.8)

### Docs & tests

- docs: render the changelog - 792 releases ([`bcb3a12`](https://github.com/JLRoper/agent-worktree-gui/commit/bcb3a1212ef647740402ce6e86d51b68e117c591))

### Other

- Row 693: the read-row detail first, and the follow that keeps it (1.197.8) (#962) ([`163bfaa`](https://github.com/JLRoper/agent-worktree-gui/commit/163bfaab0662d2e93316cd340455b6c56c46b0b7))

## v1.197.7 — 2026-11-28 · 3 commits

[`4fc21b7`](https://github.com/JLRoper/agent-worktree-gui/commit/4fc21b76753bc2586143cb52a79b1cefbe3ef8ae) · [compare v1.197.6...v1.197.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.6...v1.197.7)

### Fixed

- fix: row 570 - the singular turnoverBranch, the blank Kind cell, and STALE's repair ([`4fc21b7`](https://github.com/JLRoper/agent-worktree-gui/commit/4fc21b76753bc2586143cb52a79b1cefbe3ef8ae))

### Docs & tests

- docs(reports): the four-red page names no scratch path ([`6d219e8`](https://github.com/JLRoper/agent-worktree-gui/commit/6d219e8388a60c739af88802877eef5b4b34ef37))
- docs: render the changelog - 791 releases ([`6e6b49b`](https://github.com/JLRoper/agent-worktree-gui/commit/6e6b49be99c5b415654733ddc00b1c4a549eff0e))

## v1.197.6 — 2026-11-28 · 3 commits

[`5b86676`](https://github.com/JLRoper/agent-worktree-gui/commit/5b8667673a1daf4426501b35fb05b2952222ea50) · [compare v1.197.5...v1.197.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.5...v1.197.6)

### Fixed

- fix: four one-line reds - the alerts slice, the broadcast binding, the v1.1.0 anchor, the queue-agents wiring ([`89b6e93`](https://github.com/JLRoper/agent-worktree-gui/commit/89b6e9304c2e8dfef4bbe67aa554253281a49439))

### Docs & tests

- docs: render the changelog - 790 releases ([`7d27e82`](https://github.com/JLRoper/agent-worktree-gui/commit/7d27e8291e15d3be043e2fe22af3a68998369444))

### Other

- chore: 1.197.6 - the version this landing carries ([`5b86676`](https://github.com/JLRoper/agent-worktree-gui/commit/5b8667673a1daf4426501b35fb05b2952222ea50))

## v1.197.5 — 2026-11-28 · 2 commits

[`9e1d8f1`](https://github.com/JLRoper/agent-worktree-gui/commit/9e1d8f1de62e7f72e034dbb504a439d6d7addcba) · [compare v1.197.3...v1.197.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.3...v1.197.5)

### Fixed

- fix: land-pr refuses a CONFLICTING or DIRTY PR by name, and squashes when GitHub will not rebase (#958) ([`9e1d8f1`](https://github.com/JLRoper/agent-worktree-gui/commit/9e1d8f1de62e7f72e034dbb504a439d6d7addcba))

### Docs & tests

- docs: render the changelog - 789 releases ([`6d7d726`](https://github.com/JLRoper/agent-worktree-gui/commit/6d7d7269b71615725869c416735036b44fbeafda))

## v1.197.3 — 2026-11-28 · 2 commits

[`f44d411`](https://github.com/JLRoper/agent-worktree-gui/commit/f44d411e5f359aad9b68a8c3c55961be463a5147) · [compare v1.197.2...v1.197.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.2...v1.197.3)

### Docs & tests

- docs: render the changelog - 788 releases ([`fc90153`](https://github.com/JLRoper/agent-worktree-gui/commit/fc901531712a1389862751422ce83069789fcd5d))

### Other

- The 405 turnover at 1.197.3: today's cuts, main merged in, and the keyed turnover list (#956) ([`f44d411`](https://github.com/JLRoper/agent-worktree-gui/commit/f44d411e5f359aad9b68a8c3c55961be463a5147))

## v1.197.2 — 2026-11-28 · 4 commits

[`360d35c`](https://github.com/JLRoper/agent-worktree-gui/commit/360d35ceb5161c9f36e5883bf91ee35e47c6ebc8) · [compare v1.197.1...v1.197.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.197.1...v1.197.2)

### Fixed

- fix(settings): the cleanup section reads on demand, and its census is memoised ([`fc50782`](https://github.com/JLRoper/agent-worktree-gui/commit/fc50782d24cbe553ab54ebf91933ab4203534866))

### Docs & tests

- docs: render the changelog - 787 releases ([`57e0fb4`](https://github.com/JLRoper/agent-worktree-gui/commit/57e0fb44c670a94ea8ccd011fd423d681f816738))
- docs(reports): the chip cut's page records the landing, PR #954 at 8a73cbbb and the tag move ([`0c03e16`](https://github.com/JLRoper/agent-worktree-gui/commit/0c03e169effda91bf15125e2b9c13feae980a8fe))

### Other

- chore: 1.197.2 - the version this landing carries ([`360d35c`](https://github.com/JLRoper/agent-worktree-gui/commit/360d35ceb5161c9f36e5883bf91ee35e47c6ebc8))

## v1.197.1 — 2026-11-28 · 2 commits

[`8a73cbb`](https://github.com/JLRoper/agent-worktree-gui/commit/8a73cbbb13969833df51e5d61014598b6ed78d35) · [compare v1.196.2...v1.197.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.196.2...v1.197.1)

### Docs & tests

- docs: render the changelog - 786 releases ([`810ffc8`](https://github.com/JLRoper/agent-worktree-gui/commit/810ffc81a60da4c3165a4dc8bd6752709d6a13b6))

### Other

- Land the turnover branch 20261127_2134_TASK-405_row-405-is-the-complete (1.197.1) (#954) ([`8a73cbb`](https://github.com/JLRoper/agent-worktree-gui/commit/8a73cbbb13969833df51e5d61014598b6ed78d35))

## v1.196.2 — 2026-11-28 · 7 commits

[`e79baeb`](https://github.com/JLRoper/agent-worktree-gui/commit/e79baebbbae380b127d5d3f878578f370fa27c19) · [compare v1.196.1...v1.196.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.196.1...v1.196.2)

### Fixed

- fix(memory): bound SSE client buffering and attribution caches; report heap ([`96c81d0`](https://github.com/JLRoper/agent-worktree-gui/commit/96c81d0605734d92764f7957bfc655ba0d04d5aa))

### Docs & tests

- docs(reports): the sweep page says which suite numbers it can and cannot claim ([`caf6753`](https://github.com/JLRoper/agent-worktree-gui/commit/caf6753ee4fc1a865642cf9a8c2aab1a2fad30d4))
- docs(reports): the sweep page names the version its own cut carries, and the one above it ([`76f6304`](https://github.com/JLRoper/agent-worktree-gui/commit/76f630495978727400eb2185591b093cad8f438b))
- docs(reports): the lane count changes the verdict - O3 holds at four lanes, O1 collapses at three ([`4720561`](https://github.com/JLRoper/agent-worktree-gui/commit/4720561a47322b4dec41623969360348b87b2495))
- docs: render the changelog - 785 releases ([`2338e54`](https://github.com/JLRoper/agent-worktree-gui/commit/2338e54f56baaa6100e976f7071784f872a7f7b2))

### Other

- Re-pin the queue card and the cut dialog, and record what absolute-paths refused ([`b97cba3`](https://github.com/JLRoper/agent-worktree-gui/commit/b97cba3f470e4328e6e8302e39cd80887f096075))
- chore: 1.196.2 - the version this landing carries ([`e79baeb`](https://github.com/JLRoper/agent-worktree-gui/commit/e79baebbbae380b127d5d3f878578f370fa27c19))

## v1.196.1 — 2026-11-28 · 28 commits

[`fb1db3b`](https://github.com/JLRoper/agent-worktree-gui/commit/fb1db3bcbd016a9d9e791695ae77cbdba297ccd2) · [compare v1.196.0...v1.196.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.196.0...v1.196.1)

### Fixed

- fix(watchdog): every sentry alert names its owner and reaches that assistant ([`fabfe10`](https://github.com/JLRoper/agent-worktree-gui/commit/fabfe10acaee8e0c4239a6023dc9b4d8abdf398b))
- fix(queuesweep): a threadless row is not proven stale, and a queued row with a live job is linked ([`0168130`](https://github.com/JLRoper/agent-worktree-gui/commit/0168130ba22780b18cd8b1f10e95c85280d7efd5))

### Docs & tests

- docs: render the changelog - 784 releases ([`349c13d`](https://github.com/JLRoper/agent-worktree-gui/commit/349c13dd106597e1e6dd5b8a6117cd002629286b))
- test(watchdog): the fixture tree is a neutral path, so the absolute-paths gate stays green ([`426fdd5`](https://github.com/JLRoper/agent-worktree-gui/commit/426fdd59dc55ceacdcca831d9c603b6f7e22a9cf))
- docs(reports): the row 412 evidence - whose run it is, where one alert goes, and what was run ([`50a109f`](https://github.com/JLRoper/agent-worktree-gui/commit/50a109fdb124a9cb22f6c18973a60e0755cc23f6))
- docs(reports): the version table follows the base to 1.194.0, so the row reads 1.194.1 ([`e547eaf`](https://github.com/JLRoper/agent-worktree-gui/commit/e547eaf8ad14beb4753d2aeae5bf65d9b28d17ce))
- docs(reports): the console corner's room, proved at three zooms and two window heights ([`536feef`](https://github.com/JLRoper/agent-worktree-gui/commit/536feef4a614700acbac7938eb4df64b5a8a71b9))
- docs(reports): name the merge by its branch, not by a hash that the next merge moves ([`00c8241`](https://github.com/JLRoper/agent-worktree-gui/commit/00c8241a00b29023ad22f4133ce4f570651f8352))
- docs(reports): the suite's real counts, and the one failure that was this page ([`735cf6c`](https://github.com/JLRoper/agent-worktree-gui/commit/735cf6c85aab1dfc2b58f74b2a64d0a1c6479b54))
- docs(reports): the row 404 tag repair, with the tag table and the gate's before and after ([`fa0b90c`](https://github.com/JLRoper/agent-worktree-gui/commit/fa0b90ca2ec9ff79014c561a726d439be931dd7d))
- docs(reports): the row 404 report follows the base to 1.194.4 ([`946dda3`](https://github.com/JLRoper/agent-worktree-gui/commit/946dda3a40248c3c3f106e99a9e18dff65c1f849))
- docs(reports): the landing's rebase, the four gates that read the band, and the suite's own caveat ([`393a887`](https://github.com/JLRoper/agent-worktree-gui/commit/393a887fd5193ed2bc1e139cc438b46e4ce83f15))
- docs(reports): five drawings of one wave lane, and the 93px title that breaks today's ([`dc01e83`](https://github.com/JLRoper/agent-worktree-gui/commit/dc01e83ed27bd7378fc9d529de4567ce01fad51f))
- docs(reports): the sweep page cites the lane predicate at its own line ([`66ecf09`](https://github.com/JLRoper/agent-worktree-gui/commit/66ecf09e5af099aba913d11b10ac1e2187e8f6e0))
- docs(reports): the sweep page's tables wrap instead of clipping their last column ([`5b068e6`](https://github.com/JLRoper/agent-worktree-gui/commit/5b068e6e9486bfd1edf0b3f8e14db8b36834ef36))
- docs(reports): the 7 off-main tags are settled, and the gate reads no off-main finding ([`3309ea2`](https://github.com/JLRoper/agent-worktree-gui/commit/3309ea22dda234672ffe8892629143ece0842651))
- docs(reports): the turnover's version, read at the second rollup ([`92d6c40`](https://github.com/JLRoper/agent-worktree-gui/commit/92d6c40d435895f1b530b3a02e38188c3d8fcc76))
- docs(reports): the sweep page records both reads of main, cut and merge ([`29fa927`](https://github.com/JLRoper/agent-worktree-gui/commit/29fa927913d6102de875af456b1a9e7861adbede))
- docs(reports): the queue tab's two of five, with the store and the drawn list side by side ([`83cc07a`](https://github.com/JLRoper/agent-worktree-gui/commit/83cc07a312daca31bce22d00c9ae48caf2f2a92c))

### Other

- the console's corner stops at the pane or the viewport, and its grip is one module ([`a7be702`](https://github.com/JLRoper/agent-worktree-gui/commit/a7be70259628c5be000b63efe5a3cc2a69505556))
- tools: a release tag must name a commit main carries ([`14bd369`](https://github.com/JLRoper/agent-worktree-gui/commit/14bd36989ba0c5de112b313074d2f431bbff0225))
- gates: the console height and resize read the one band, and the two CSS readers read the split sheets ([`4ef1555`](https://github.com/JLRoper/agent-worktree-gui/commit/4ef155510c3114324681f15ee600c25d1ac2a4e9))
- tools: read the page's sheets through one helper, and seed the queue gate's live holder ([`fe999c6`](https://github.com/JLRoper/agent-worktree-gui/commit/fe999c67edf1c8bcfe1081ecd772e600829a4627))
- tools: the queue gate's holder needs no tree, so it adds no drive-letter path ([`20fd69b`](https://github.com/JLRoper/agent-worktree-gui/commit/20fd69b24610626b51e61e1ad61321b90b5c960f))
- tools: the split gate's own version comes from the turnover branch, and the sweep page follows it ([`1d2a33d`](https://github.com/JLRoper/agent-worktree-gui/commit/1d2a33d5bd36201d9014b223b467a004aaaa95de))
- tools: the two console gates read the page's sheets through the helper too ([`c7d15c8`](https://github.com/JLRoper/agent-worktree-gui/commit/c7d15c83593ac12758bce8d35165328637541f04))
- the queue tab draws every open row, and re-reads when the queue file moves ([`1df6322`](https://github.com/JLRoper/agent-worktree-gui/commit/1df63221277d7f4d26af99a32be3a1fd7b74e3c7))
- chore: 1.196.1 - the version this landing carries, above main's 1.196.0 ([`fb1db3b`](https://github.com/JLRoper/agent-worktree-gui/commit/fb1db3bcbd016a9d9e791695ae77cbdba297ccd2))

## v1.196.0 — 2026-11-28 · 6 commits

[`c7cf6da`](https://github.com/JLRoper/agent-worktree-gui/commit/c7cf6da4759d94c16f102198c476496a5cedf380) · [compare v1.195.0...v1.196.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.195.0...v1.196.0)

### Added

- feat(settings): the sessions target offers an unused-for window (24h / 7d / 30d) ([`8ec9933`](https://github.com/JLRoper/agent-worktree-gui/commit/8ec9933af124d9b5b44b7c1cc6c5868c6a89ab46))
- feat(settings): prune Hermes session and checkpoint stores from storage & cleanup ([`a69d1cb`](https://github.com/JLRoper/agent-worktree-gui/commit/a69d1cb3d86fdcd3b083abfbefd19a65a6cde5e4))

### Fixed

- fix(settings): the Processes heading shows the census, not the target count ([`a3dbdec`](https://github.com/JLRoper/agent-worktree-gui/commit/a3dbdec39c8282e3bd026f2d9f7c0c27cd38c3a4))
- fix(settings): a Hermes prune's press waits past its VACUUM ([`7f70c6a`](https://github.com/JLRoper/agent-worktree-gui/commit/7f70c6a417233699f5bdf954bce535e4a752c08f))

### Docs & tests

- docs: render the changelog - 783 releases ([`52708bb`](https://github.com/JLRoper/agent-worktree-gui/commit/52708bbf69a3bd22e16eeb820a63b82600ba6ff6))

### Other

- chore: 1.196.0 - the version this landing carries ([`c7cf6da`](https://github.com/JLRoper/agent-worktree-gui/commit/c7cf6da4759d94c16f102198c476496a5cedf380))

## v1.195.0 — 2026-11-28 · 5 commits

[`77e0db8`](https://github.com/JLRoper/agent-worktree-gui/commit/77e0db8ab4766e94fed1f1e036a62d8193fe7ce8) · [compare v1.194.4...v1.195.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.194.4...v1.195.0)

### Added

- feat(settings): add maintenance storage and cleanup endpoints ([`ae27177`](https://github.com/JLRoper/agent-worktree-gui/commit/ae27177e17783f4418ae1eb6a811978ebadff4b4))
- feat(settings): storage & cleanup on the General tab ([`cbb7171`](https://github.com/JLRoper/agent-worktree-gui/commit/cbb717113d1bd5816cae5cc4806bddbc41211e65))

### Fixed

- fix(settings): a refused clean answers 200 with its reason, so the tab shows it ([`55ebdbb`](https://github.com/JLRoper/agent-worktree-gui/commit/55ebdbb1012b39521ec6d5965b9b2e13435a2df4))

### Docs & tests

- docs: render the changelog - 782 releases ([`5bc3955`](https://github.com/JLRoper/agent-worktree-gui/commit/5bc3955e15cd8937817f12f83012fb1215dace4d))

### Other

- chore: 1.195.0 - the version this landing carries ([`77e0db8`](https://github.com/JLRoper/agent-worktree-gui/commit/77e0db8ab4766e94fed1f1e036a62d8193fe7ce8))

## v1.194.4 — 2026-11-28 · 5 commits

[`dd8475c`](https://github.com/JLRoper/agent-worktree-gui/commit/dd8475c49533597c6c54b7df713ed6f740f94e21) · [compare v1.194.3...v1.194.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.194.3...v1.194.4)

### Fixed

- fix(kind): an upgraded R or I reads T, with the kind it was in its tooltip ([`5c84c3e`](https://github.com/JLRoper/agent-worktree-gui/commit/5c84c3e5d543ff3f54f9e609350d26aad88d923b))

### Docs & tests

- docs: render the changelog - 781 releases ([`b5d4a3a`](https://github.com/JLRoper/agent-worktree-gui/commit/b5d4a3a6322ad3cd6a77d8d19c605029e4f0dfd7))
- test(kind): the branch-kind gate proves the upgraded T, the unlifted I, and the shipped vocabulary ([`9b1aedc`](https://github.com/JLRoper/agent-worktree-gui/commit/9b1aedc77bae4a25a4ed18f46eb4e837cc9f0124))
- test(kind): the gate's cut name is short enough to find its own row ([`360995b`](https://github.com/JLRoper/agent-worktree-gui/commit/360995b499d72a217539c6253f0e9f776e4ffebe))

### Other

- chore: 1.194.4 - the version this landing carries ([`dd8475c`](https://github.com/JLRoper/agent-worktree-gui/commit/dd8475c49533597c6c54b7df713ed6f740f94e21))

## v1.194.3 — 2026-11-28 · 3 commits

[`c1fd71d`](https://github.com/JLRoper/agent-worktree-gui/commit/c1fd71dec39e074395f4f12c95b3d29810a519fc) · [compare v1.194.0...v1.194.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.194.0...v1.194.3)

### Docs & tests

- docs: render the changelog - 780 releases ([`632af65`](https://github.com/JLRoper/agent-worktree-gui/commit/632af6599ae84a10e41c3bd8864a2ca2425ef602))
- test: the css split gate judges a cross-sheet move by the rule multiset ([`b14a286`](https://github.com/JLRoper/agent-worktree-gui/commit/b14a286c347a2f6d72c03c2a92e4eefb4d664136))

### Other

- chore: 1.194.3 - the version this landing carries ([`c1fd71d`](https://github.com/JLRoper/agent-worktree-gui/commit/c1fd71dec39e074395f4f12c95b3d29810a519fc))

## v1.194.0 — 2026-11-27 · 5 commits

[`0217ca1`](https://github.com/JLRoper/agent-worktree-gui/commit/0217ca168cf249a9d43b8a3596f6cce8d7c7a834) · [compare v1.193.0...v1.194.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.193.0...v1.194.0)

### Docs & tests

- docs(report): the landing's version, and long row text that wraps inside its table ([`3216c0f`](https://github.com/JLRoper/agent-worktree-gui/commit/3216c0f857468cb51b91acafb6ec8c729e70180e))
- docs: render the changelog - 779 releases ([`c2ecc06`](https://github.com/JLRoper/agent-worktree-gui/commit/c2ecc06071bc37c287ec0febb3c0f645932ac968))

### Other

- tools: review the 1.191.0 split, and measure what it left behind ([`8fd19ac`](https://github.com/JLRoper/agent-worktree-gui/commit/8fd19acceae33c492a4872322fa1f18ba3a2b97b))
- css: give the cut dialog, the board table and the console composer their own sheets ([`a4cb193`](https://github.com/JLRoper/agent-worktree-gui/commit/a4cb193d59ebffc23ea5accd4559e3656f63315d))
- chore: 1.194.0 - the version this landing carries ([`0217ca1`](https://github.com/JLRoper/agent-worktree-gui/commit/0217ca168cf249a9d43b8a3596f6cce8d7c7a834))

## v1.193.0 — 2026-11-27 · 5 commits

[`bad0742`](https://github.com/JLRoper/agent-worktree-gui/commit/bad07428d0f4304691dbfd964418ec3aa7dcab26) · [compare v1.192.0...v1.193.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.192.0...v1.193.0)

### Fixed

- fix(spawn): a fresh turnover container is not a landed one, and a resume keeps its own tree ([`874cbe1`](https://github.com/JLRoper/agent-worktree-gui/commit/874cbe19cd879aed0134ac4c27808f92289dcf55))

### Changed

- style(spawn): plain ASCII in the record lines this landing adds, so a journal line reads the same in any console ([`80113b5`](https://github.com/JLRoper/agent-worktree-gui/commit/80113b59cbfe8887c5d9c921572a06ec7a955880))

### Docs & tests

- docs(reports): the row 401 research brief, with the store reads and the suite's own attribution ([`ef80d92`](https://github.com/JLRoper/agent-worktree-gui/commit/ef80d92d1a0a86300c02070a24f0d35d44216eea))

### Other

- Lead each agent line with project:branch and end the row with the run chip ([`f926cf3`](https://github.com/JLRoper/agent-worktree-gui/commit/f926cf32169f60a8659a860c061060d8ac223343))
- chore: 1.193.0 - the version this landing carries ([`bad0742`](https://github.com/JLRoper/agent-worktree-gui/commit/bad07428d0f4304691dbfd964418ec3aa7dcab26))

## v1.192.0 — 2026-11-27 · 3 commits

[`00fa30b`](https://github.com/JLRoper/agent-worktree-gui/commit/00fa30b0cc62e5caac38c04b7be9ba6b786b9784) · [compare v1.191.3...v1.192.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.191.3...v1.192.0)

### Fixed

- fix(spawn): a SPAWN line cannot vanish, and a spawn cannot start in an unfit tree ([`f71dc35`](https://github.com/JLRoper/agent-worktree-gui/commit/f71dc3569937d3c4147817ef291a679bfe923f69))

### Docs & tests

- docs: render the changelog - 777 releases ([`0c28cef`](https://github.com/JLRoper/agent-worktree-gui/commit/0c28cef0e74a1f4b0efeb084aeb3316861f823c2))

### Other

- chore: 1.192.0 - the version this landing carries ([`00fa30b`](https://github.com/JLRoper/agent-worktree-gui/commit/00fa30b0cc62e5caac38c04b7be9ba6b786b9784))

## v1.191.3 — 2026-11-27 · 4 commits

[`d54bd9b`](https://github.com/JLRoper/agent-worktree-gui/commit/d54bd9bdb37c5c454535acad2433c94c97fbc809) · [compare v1.191.2...v1.191.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.191.2...v1.191.3)

### Fixed

- fix(search): the popover places and drags in layout px, so page zoom cannot slide it ([`2cb7344`](https://github.com/JLRoper/agent-worktree-gui/commit/2cb734447629a50ea15eb726ba5aac8832e02da2))

### Docs & tests

- docs: render the changelog - 776 releases ([`1933da6`](https://github.com/JLRoper/agent-worktree-gui/commit/1933da6689902b1c457d03c2820c9c8495d6251d))
- test(search): pin the popover's zoom conversion at 110% in the unit test ([`0b02ec7`](https://github.com/JLRoper/agent-worktree-gui/commit/0b02ec70b965c372f313a6ec607a34741cf29b05))

### Other

- chore: 1.191.3 - the version this landing carries ([`d54bd9b`](https://github.com/JLRoper/agent-worktree-gui/commit/d54bd9bdb37c5c454535acad2433c94c97fbc809))

## v1.191.2 — 2026-11-27 · 5 commits

[`69c9ce1`](https://github.com/JLRoper/agent-worktree-gui/commit/69c9ce1ca9b3e156953d0ace204b1cbe59b0c4e9) · [compare v1.191.1...v1.191.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.191.1...v1.191.2)

### Fixed

- fix(boot): skip the tree-names sweep where no worktree exists, and read the locals maps in one for-each-ref ([`437ff0c`](https://github.com/JLRoper/agent-worktree-gui/commit/437ff0ce4184816d606ff8a0c3a7cc0fa087b5a9))
- fix(perf): a boot's job delta repaints the board once, not once per card ([`63b7430`](https://github.com/JLRoper/agent-worktree-gui/commit/63b74301782dd38b7773fbf089d9ee4d1e529f19))
- fix(settings): the Skills tab's read is memoised, so a page load does not re-walk every root ([`a18bc2d`](https://github.com/JLRoper/agent-worktree-gui/commit/a18bc2dbb08c2ed5ee36213ea4146ee7b949de07))

### Docs & tests

- test: the settle proof waits on its own clock, not the prime's ([`bcb27ed`](https://github.com/JLRoper/agent-worktree-gui/commit/bcb27eda622df820c79ab15d27f4b35360b2a7c9))

### Other

- chore: 1.191.2 - the version this landing carries ([`69c9ce1`](https://github.com/JLRoper/agent-worktree-gui/commit/69c9ce1ca9b3e156953d0ace204b1cbe59b0c4e9))

## v1.191.1 — 2026-11-27 · 2 commits

[`14bddc9`](https://github.com/JLRoper/agent-worktree-gui/commit/14bddc9fd0f9119f324702082069013020adb401) · [compare v1.191.0...v1.191.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.191.0...v1.191.1)

### Fixed

- fix: a settled run reads done on /api/state, and the turn head says done ([`d64f21d`](https://github.com/JLRoper/agent-worktree-gui/commit/d64f21d86717fb6b14313fd2e5c912b27e17cbcd))

### Other

- chore: 1.191.1 - the version this landing carries ([`14bddc9`](https://github.com/JLRoper/agent-worktree-gui/commit/14bddc9fd0f9119f324702082069013020adb401))

## v1.191.0 — 2026-11-27 · 2 commits

[`db28778`](https://github.com/JLRoper/agent-worktree-gui/commit/db287788d601342a2ac46f0c364281cd2ba85deb) · [compare v1.190.0...v1.191.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.190.0...v1.191.0)

### Docs & tests

- docs: render the changelog - 773 releases ([`71ac71b`](https://github.com/JLRoper/agent-worktree-gui/commit/71ac71b963aa326538d897c5d76e1de652c261c1))

### Other

- public/style.css splits into 19 per-surface sheets, every rule verbatim (#940) ([`db28778`](https://github.com/JLRoper/agent-worktree-gui/commit/db287788d601342a2ac46f0c364281cd2ba85deb))

## v1.190.0 — 2026-11-27 · 3 commits

[`b0e1723`](https://github.com/JLRoper/agent-worktree-gui/commit/b0e1723584d4765292e79587c383279f922a92b5) · [compare v1.189.1...v1.190.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.189.1...v1.190.0)

### Docs & tests

- docs: render the changelog - 772 releases ([`fb0e921`](https://github.com/JLRoper/agent-worktree-gui/commit/fb0e921661cf28b9b1f6d8428a30ad29a7186450))

### Other

- Fold the Initiatives tab by default and hold the pressed head at the pane's foot ([`b5aa7a4`](https://github.com/JLRoper/agent-worktree-gui/commit/b5aa7a44871ba22b4051eb1147738ba149c5edc0))
- chore: 1.190.0 - the version this landing carries ([`b0e1723`](https://github.com/JLRoper/agent-worktree-gui/commit/b0e1723584d4765292e79587c383279f922a92b5))

## v1.189.1 — 2026-11-27 · 2 commits

[`9230587`](https://github.com/JLRoper/agent-worktree-gui/commit/9230587067cb91cce5c7985b6dd2df04f1589278) · [compare v1.189.0...v1.189.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.189.0...v1.189.1)

### Fixed

- fix(turnover): the row's cut sentence is drawn from the stored kind ([`8f46fde`](https://github.com/JLRoper/agent-worktree-gui/commit/8f46fdeb4b44fd8356e793c36de991dd96e362d2))

### Other

- chore: 1.189.1 - the version this landing carries ([`9230587`](https://github.com/JLRoper/agent-worktree-gui/commit/9230587067cb91cce5c7985b6dd2df04f1589278))

## v1.189.0 — 2026-11-27 · 2 commits

[`623f386`](https://github.com/JLRoper/agent-worktree-gui/commit/623f386458c545827a9bc3350bfc861310175299) · [compare v1.182.0...v1.189.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.182.0...v1.189.0)

### Docs & tests

- docs: render the changelog - 770 releases ([`151d0e6`](https://github.com/JLRoper/agent-worktree-gui/commit/151d0e6627c75bd8f22890cd0bd96dd243ee304d))

### Other

- Land the turnover branch 20261127_1422_TASK-371_build-the-initiative-tag (1.189.0) (#937) ([`623f386`](https://github.com/JLRoper/agent-worktree-gui/commit/623f386458c545827a9bc3350bfc861310175299))

## v1.182.0 — 2026-11-27 · 2 commits

[`d9040f0`](https://github.com/JLRoper/agent-worktree-gui/commit/d9040f06d9dfb5dadbfa1e2a117ef3e70a60cec2) · [compare v1.181.3...v1.182.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.181.3...v1.182.0)

### Added

- feat(perf): the client perf recorder loads only for a tab that asks with ?perf=1 ([`bf55838`](https://github.com/JLRoper/agent-worktree-gui/commit/bf55838e4aff89d7db6698fc757bf29641118712))

### Other

- chore: 1.182.0 - the version this landing carries ([`d9040f0`](https://github.com/JLRoper/agent-worktree-gui/commit/d9040f06d9dfb5dadbfa1e2a117ef3e70a60cec2))

## v1.181.3 — 2026-11-27 · 5 commits

[`2d45b54`](https://github.com/JLRoper/agent-worktree-gui/commit/2d45b5409e2c3fb5bd16536d78e3fb59a65fdf33) · [compare v1.181.2...v1.181.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.181.2...v1.181.3)

### Fixed

- fix(restart): a bounce takes the port at once, and a RESTART line waits for nothing ([`c016df0`](https://github.com/JLRoper/agent-worktree-gui/commit/c016df081550070a5d0d22bdf0eb0cc5b1418e67))

### Docs & tests

- docs(report): the full suite's answer on the corner's second defect ([`7598033`](https://github.com/JLRoper/agent-worktree-gui/commit/7598033e73c6349183d72015acf6490561ddd5f0))
- docs: render the changelog - 768 releases ([`7ee08e4`](https://github.com/JLRoper/agent-worktree-gui/commit/7ee08e4343f5d8d57f66469e2ce0241246ccb843))
- test(verify): the restart-line gate bounces the build it says it bounces ([`c78e961`](https://github.com/JLRoper/agent-worktree-gui/commit/c78e96192565f1a7f75a86eb6fa86b288e75bda9))

### Other

- chore: 1.181.3 - the version this landing carries ([`2d45b54`](https://github.com/JLRoper/agent-worktree-gui/commit/2d45b5409e2c3fb5bd16536d78e3fb59a65fdf33))

## v1.181.2 — 2026-11-26 · 4 commits

[`3a549f5`](https://github.com/JLRoper/agent-worktree-gui/commit/3a549f59678b13e5498d6350f6a90dfdcf14bff5) · [compare v1.181.0...v1.181.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.181.0...v1.181.2)

### Docs & tests

- docs: point the child-worktree page at the refined kind model ([`8e6beb7`](https://github.com/JLRoper/agent-worktree-gui/commit/8e6beb71f884b52b30e2392c282f46b3eb6ec6e3))
- docs: render the changelog - 767 releases ([`d84346c`](https://github.com/JLRoper/agent-worktree-gui/commit/d84346c78f9fe72c24d8e57f3c22c6f82468249c))

### Other

- Put the console's corner grip on the console's own box ([`294f623`](https://github.com/JLRoper/agent-worktree-gui/commit/294f623394539da960cb8579ec120a4022252210))
- chore: 1.181.2 - the version this landing carries ([`3a549f5`](https://github.com/JLRoper/agent-worktree-gui/commit/3a549f59678b13e5498d6350f6a90dfdcf14bff5))

## v1.181.0 — 2026-11-26 · 3 commits

[`9943718`](https://github.com/JLRoper/agent-worktree-gui/commit/99437183b3c1808fb4bc1cc8d8ed664e1cd72fe1) · [compare v1.180.2...v1.181.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.180.2...v1.181.0)

### Added

- feat(kinds): turnover is the feature container, and a child of one is research or implementation ([`a43902d`](https://github.com/JLRoper/agent-worktree-gui/commit/a43902d2d84de17e6e96eae324293721042c38b8))

### Docs & tests

- docs: render the changelog - 766 releases ([`694a493`](https://github.com/JLRoper/agent-worktree-gui/commit/694a4936106cf20c2dcb81510118b8082606246f))

### Other

- chore: 1.181.0 - the version this landing carries ([`9943718`](https://github.com/JLRoper/agent-worktree-gui/commit/99437183b3c1808fb4bc1cc8d8ed664e1cd72fe1))

## v1.180.2 — 2026-11-26 · 2 commits

[`bd56cd9`](https://github.com/JLRoper/agent-worktree-gui/commit/bd56cd9886ae682bd248518a6ea4836443db6e9f) · [compare v1.180.1...v1.180.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.180.1...v1.180.2)

### Docs & tests

- docs: render the changelog - 765 releases ([`fcf5ee0`](https://github.com/JLRoper/agent-worktree-gui/commit/fcf5ee09df54647d1404eb8eb631356a08b6aea3))

### Other

- Stop the console corner giving back a past-room drag on release ([`bd56cd9`](https://github.com/JLRoper/agent-worktree-gui/commit/bd56cd9886ae682bd248518a6ea4836443db6e9f))

## v1.180.1 — 2026-11-26 · 3 commits

[`197833c`](https://github.com/JLRoper/agent-worktree-gui/commit/197833c31904f8adede2a158f76d37ea3ea6ea3e) · [compare v1.180.0...v1.180.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.180.0...v1.180.1)

### Docs & tests

- docs: render the changelog - 764 releases ([`9d1afe1`](https://github.com/JLRoper/agent-worktree-gui/commit/9d1afe18af2b05141d9e5ab2ecff165d27a59b33))
- test(tools): a measurement of the console corner's release bounce ([`4527f02`](https://github.com/JLRoper/agent-worktree-gui/commit/4527f02ad308b48a1c652902b15f29ef23debe78))

### Other

- chore: 1.180.1 - the version this landing carries ([`197833c`](https://github.com/JLRoper/agent-worktree-gui/commit/197833c31904f8adede2a158f76d37ea3ea6ea3e))

## v1.180.0 — 2026-11-26 · 3 commits

[`f22ccdb`](https://github.com/JLRoper/agent-worktree-gui/commit/f22ccdb1ff1124496759e58c07ea223da34b553e) · [compare v1.179.1...v1.180.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.179.1...v1.180.0)

### Added

- feat(kinds): three tree kinds, the turnover policy, and the asks that follow ([`47a2f84`](https://github.com/JLRoper/agent-worktree-gui/commit/47a2f844d7ca3dc544a16e0fc085b94c85b80a89))

### Docs & tests

- docs: render the changelog - 763 releases ([`91ff4db`](https://github.com/JLRoper/agent-worktree-gui/commit/91ff4dbf3c002195f8a7f00ad5b074e64674475e))

### Other

- chore: 1.180.0 - the version this landing carries ([`f22ccdb`](https://github.com/JLRoper/agent-worktree-gui/commit/f22ccdb1ff1124496759e58c07ea223da34b553e))

## v1.179.1 — 2026-11-26 · 2 commits

[`6ed9fe5`](https://github.com/JLRoper/agent-worktree-gui/commit/6ed9fe5691fd68e866be764c2cc5b8c3da59304f) · [compare v1.179.0...v1.179.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.179.0...v1.179.1)

### Fixed

- fix(roles): the manager drives every agent to its landing, not always a PR ([`6ed9fe5`](https://github.com/JLRoper/agent-worktree-gui/commit/6ed9fe5691fd68e866be764c2cc5b8c3da59304f))

### Docs & tests

- docs: render the changelog - 762 releases ([`00393cf`](https://github.com/JLRoper/agent-worktree-gui/commit/00393cfe66bfc1c3d0f409cb5f54e21af802fd25))

## v1.179.0 — 2026-11-26 · 3 commits

[`97c8581`](https://github.com/JLRoper/agent-worktree-gui/commit/97c8581537f0b2be06114b6c18b0737dd9c8beb5) · [compare v1.178.2...v1.179.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.178.2...v1.179.0)

### Added

- feat(initiatives): the notes section folds, and its count stays on the head ([`dfbc17c`](https://github.com/JLRoper/agent-worktree-gui/commit/dfbc17c69a0615997103b7fa406d89781ff7a787))

### Docs & tests

- docs: render the changelog - 761 releases ([`b2244f0`](https://github.com/JLRoper/agent-worktree-gui/commit/b2244f0e05962f7a581ce5302157d88a30b9d268))

### Other

- chore: 1.179.0 - the version this landing carries ([`97c8581`](https://github.com/JLRoper/agent-worktree-gui/commit/97c8581537f0b2be06114b6c18b0737dd9c8beb5))

## v1.178.2 — 2026-11-26 · 3 commits

[`6391fb5`](https://github.com/JLRoper/agent-worktree-gui/commit/6391fb531a9e53741d9d606ffaf3b5d4ae2135f7) · [compare v1.178.1...v1.178.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.178.1...v1.178.2)

### Fixed

- fix(permissions): a run's own approval reaches the permission history ([`bfd3631`](https://github.com/JLRoper/agent-worktree-gui/commit/bfd36318330178cc074fb83d6cccd68cb18cc193))

### Docs & tests

- docs: render the changelog - 760 releases ([`6330cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/6330cb5cb14e757318a3e00abe7acfc5842a134e))

### Other

- chore: 1.178.2 - the version this landing carries ([`6391fb5`](https://github.com/JLRoper/agent-worktree-gui/commit/6391fb531a9e53741d9d606ffaf3b5d4ae2135f7))

## v1.178.1 — 2026-11-26 · 3 commits

[`f373546`](https://github.com/JLRoper/agent-worktree-gui/commit/f3735462b3844d0ddb213589dfbc78b47336dbb6) · [compare v1.178.0...v1.178.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.178.0...v1.178.1)

### Fixed

- fix(hosts): a fresh clone reads its host from its own remote ([`f285d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/f285d6e2688f13ec77c3e59e399514f7f6908317))

### Docs & tests

- docs: render the changelog - 759 releases ([`159e379`](https://github.com/JLRoper/agent-worktree-gui/commit/159e379c33117b3b8050118b4725032b68aef3df))

### Other

- chore: 1.178.1 - the version this landing carries ([`f373546`](https://github.com/JLRoper/agent-worktree-gui/commit/f3735462b3844d0ddb213589dfbc78b47336dbb6))

## v1.178.0 — 2026-11-26 · 3 commits

[`9e02837`](https://github.com/JLRoper/agent-worktree-gui/commit/9e02837c2811866dc26f7b7b1b25c90f1bbdac72) · [compare v1.177.0...v1.178.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.177.0...v1.178.0)

### Added

- feat(chart): the initiative chip opens that card in the Initiatives pane, unfolded and flashed ([`85a6dbc`](https://github.com/JLRoper/agent-worktree-gui/commit/85a6dbc0874c66d3d3de103578e116135be0ba9f))

### Docs & tests

- docs: render the changelog - 758 releases ([`41c0be7`](https://github.com/JLRoper/agent-worktree-gui/commit/41c0be76717e0ed4c6fbb3233e09d954e6773947))

### Other

- chore: 1.178.0 - the version this landing carries ([`9e02837`](https://github.com/JLRoper/agent-worktree-gui/commit/9e02837c2811866dc26f7b7b1b25c90f1bbdac72))

## v1.177.0 — 2026-11-25 · 2 commits

[`eaf224f`](https://github.com/JLRoper/agent-worktree-gui/commit/eaf224fc4a131059b47e678ed3b5585204e3cf4f) · [compare v1.176.4...v1.177.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.176.4...v1.177.0)

### Added

- feat: reap a stuck worker turn, force compaction past a threshold, and chip it on the row ([`eaf224f`](https://github.com/JLRoper/agent-worktree-gui/commit/eaf224fc4a131059b47e678ed3b5585204e3cf4f))

### Docs & tests

- docs: render the changelog - 757 releases ([`c2776f7`](https://github.com/JLRoper/agent-worktree-gui/commit/c2776f7f2d97cc44e462dc58b4268e3fa3884e18))

## v1.176.4 — 2026-11-25 · 6 commits

[`a7483e8`](https://github.com/JLRoper/agent-worktree-gui/commit/a7483e8d3eb33fd1b826ca05a833e54f0710f68b) · [compare v1.176.3...v1.176.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.176.3...v1.176.4)

### Fixed

- fix(console): a folded thought row is measured off the row ([`583c659`](https://github.com/JLRoper/agent-worktree-gui/commit/583c65955dd44a2f1c0604ea0c9d81039ddc1aeb))
- fix(console): the rebuild fits its rows before the page is measured ([`8436ac4`](https://github.com/JLRoper/agent-worktree-gui/commit/8436ac4f418797e5baa65d889f629430126a84e3))

### Docs & tests

- test(header): the tab-strip counts follow the removal, and the report carries the suite reading ([`15534df`](https://github.com/JLRoper/agent-worktree-gui/commit/15534dff5321ca89357ff6e14b6e7d2b9030a972))
- docs: render the changelog - 756 releases ([`a4c1f80`](https://github.com/JLRoper/agent-worktree-gui/commit/a4c1f805b8f79a97660631d118ec5bd393d7b0fa))
- test(verify): the gate opens a live row and --root boots the tree it names ([`b70527c`](https://github.com/JLRoper/agent-worktree-gui/commit/b70527c20d6bb3d38cb80c2593f47bf33c988fda))

### Other

- chore: 1.176.4 - the version this landing carries ([`a7483e8`](https://github.com/JLRoper/agent-worktree-gui/commit/a7483e8d3eb33fd1b826ca05a833e54f0710f68b))

## v1.176.3 — 2026-11-25 · 5 commits

[`18276b8`](https://github.com/JLRoper/agent-worktree-gui/commit/18276b8671cfc36264b0922fbf91c23b9673b611) · [compare v1.176.2...v1.176.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.176.2...v1.176.3)

### Added

- feat(header): the Human button is gone, its four kinds keep their own controls ([`78a2181`](https://github.com/JLRoper/agent-worktree-gui/commit/78a218186dc909dc3843ef13ca3f7aa0ca829e2d))

### Fixed

- fix(collisions): a note with no counterpart names no rule, not an invented order ([`ea0320e`](https://github.com/JLRoper/agent-worktree-gui/commit/ea0320e845cff33f23e588b65537454f1c390dbd))

### Docs & tests

- test(header): the order test names Collisions and Permissions ([`89b1c9f`](https://github.com/JLRoper/agent-worktree-gui/commit/89b1c9f5d20ac6ff7642367a79fb2ed0ad261336))
- docs: render the changelog - 755 releases ([`36fb301`](https://github.com/JLRoper/agent-worktree-gui/commit/36fb3017a2021128d230bb3404e5f597bf9a2900))

### Other

- chore: 1.176.3 - the version this landing carries ([`18276b8`](https://github.com/JLRoper/agent-worktree-gui/commit/18276b8671cfc36264b0922fbf91c23b9673b611))

## v1.176.2 — 2026-11-25 · 4 commits

[`25f3906`](https://github.com/JLRoper/agent-worktree-gui/commit/25f39067a384f89fd0196a16cc0dd41d3f1d635a) · [compare v1.176.1...v1.176.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.176.1...v1.176.2)

### Added

- feat(collisions): a Collisions button beside Clarify, with the reason as a field ([`eafb1ad`](https://github.com/JLRoper/agent-worktree-gui/commit/eafb1addc67131ccd01cfdb065057288503f8163))

### Docs & tests

- test(gate): the corner gate runs at the reader's screen height and names a missed press ([`666658b`](https://github.com/JLRoper/agent-worktree-gui/commit/666658b340cabae21b91a2189fe9138108083827))
- docs: render the changelog - 754 releases ([`8e78227`](https://github.com/JLRoper/agent-worktree-gui/commit/8e78227e759439a0694b5a19f791347978ea0270))

### Other

- chore: 1.176.2 - the version this landing carries ([`25f3906`](https://github.com/JLRoper/agent-worktree-gui/commit/25f39067a384f89fd0196a16cc0dd41d3f1d635a))

## v1.176.1 — 2026-11-25 · 3 commits

[`1900f5f`](https://github.com/JLRoper/agent-worktree-gui/commit/1900f5f8608154466b6c01633f4d08d53b78cf51) · [compare v1.176.0...v1.176.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.176.0...v1.176.1)

### Fixed

- fix(console): a press on the corner is not a resize on a zoomed page ([`2665534`](https://github.com/JLRoper/agent-worktree-gui/commit/266553470a2d77e4b9278c8a40e79fe0eb0f06d6))

### Docs & tests

- docs: render the changelog - 753 releases ([`83ec04e`](https://github.com/JLRoper/agent-worktree-gui/commit/83ec04eff69e8315ee12290ac28f6c027787b325))

### Other

- chore: 1.176.1 - the version this landing carries ([`1900f5f`](https://github.com/JLRoper/agent-worktree-gui/commit/1900f5f8608154466b6c01633f4d08d53b78cf51))

## v1.176.0 — 2026-11-25 · 7 commits

[`58231d8`](https://github.com/JLRoper/agent-worktree-gui/commit/58231d814188c945ebdf32d2ea4d9632e1c3b999) · [compare v1.174.0...v1.176.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.174.0...v1.176.0)

### Added

- feat(header): the Permissions button - a live count, a popup that answers, and a durable history ([`e288a82`](https://github.com/JLRoper/agent-worktree-gui/commit/e288a82975eb3152631427bc833a286114831728))
- feat(header): the Permissions badge counts /api/state's own approvals ([`249cd47`](https://github.com/JLRoper/agent-worktree-gui/commit/249cd47fc61d96256c6602d0d369adf8e9ad8ec2))

### Docs & tests

- docs: the report's shot folder and line citations follow the rebase onto 1.173.2 ([`6f9ee9e`](https://github.com/JLRoper/agent-worktree-gui/commit/6f9ee9e226dbc18b67e66084198794b18deb44b9))
- docs: render the changelog - 752 releases ([`1477c2a`](https://github.com/JLRoper/agent-worktree-gui/commit/1477c2a952feb1bee4db7023a52a0b0843489e8d))
- docs: the Permissions row's evidence page ([`1d7284b`](https://github.com/JLRoper/agent-worktree-gui/commit/1d7284b3ff1338f8b3fd62801b0c63041ae1d59d))

### Other

- chore: the stale-page guard's comment reads with a hyphen ([`dc6eb36`](https://github.com/JLRoper/agent-worktree-gui/commit/dc6eb36b11c85feb83165eef86fc32bded6a9b57))
- chore: 1.176.0 - the version this landing carries ([`58231d8`](https://github.com/JLRoper/agent-worktree-gui/commit/58231d814188c945ebdf32d2ea4d9632e1c3b999))

## v1.174.0 — 2026-11-25 · 3 commits

[`d51397e`](https://github.com/JLRoper/agent-worktree-gui/commit/d51397e907aa20dded2dd6b94b9fb29e99929987) · [compare v1.173.2...v1.174.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.173.2...v1.174.0)

### Added

- feat(initiatives): the note log above the Assistants fold, and the two boxes the right way round ([`44b82c6`](https://github.com/JLRoper/agent-worktree-gui/commit/44b82c62e79400d0c304eaf51fe0f007192f3f21))

### Docs & tests

- docs: the note log report, with the four screenshots its gate produced ([`95bec32`](https://github.com/JLRoper/agent-worktree-gui/commit/95bec321ca66d2a3db9180803b7b8d68ef04355e))

### Other

- chore: 1.174.0 - the version this landing carries ([`d51397e`](https://github.com/JLRoper/agent-worktree-gui/commit/d51397e907aa20dded2dd6b94b9fb29e99929987))

## v1.173.2 — 2026-11-24 · 3 commits

[`7a8227c`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8227c53e016407e892c64fdbf95553af9704a9) · [compare v1.173.1...v1.173.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.173.1...v1.173.2)

### Fixed

- fix: the four console corner defects the gate could not see ([`138670f`](https://github.com/JLRoper/agent-worktree-gui/commit/138670feddc8fe49d446eed1accd4df62baf0cea))

### Docs & tests

- docs: render the changelog - 750 releases ([`02ba621`](https://github.com/JLRoper/agent-worktree-gui/commit/02ba6219d280b0ddabc80c3f5212d2e7af48b401))

### Other

- chore: 1.173.2 - the version this landing carries ([`7a8227c`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8227c53e016407e892c64fdbf95553af9704a9))

## v1.173.1 — 2026-11-24 · 2 commits

[`e969098`](https://github.com/JLRoper/agent-worktree-gui/commit/e969098e6ca0678a0c3d64f91dd9b88c64a6646a) · [compare v1.173.0...v1.173.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.173.0...v1.173.1)

### Performance

- perf(state): a longer rebuild floor while a full pass is walking the fleet ([`e969098`](https://github.com/JLRoper/agent-worktree-gui/commit/e969098e6ca0678a0c3d64f91dd9b88c64a6646a))

### Docs & tests

- docs: render the changelog - 749 releases ([`03049a1`](https://github.com/JLRoper/agent-worktree-gui/commit/03049a1723db3bf4ed0d08b6a3180ea8bc3dd201))

## v1.173.0 — 2026-11-24 · 3 commits

[`812a010`](https://github.com/JLRoper/agent-worktree-gui/commit/812a010df176209e1f615fabd6b6f2e762205676) · [compare v1.172.1...v1.173.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.172.1...v1.173.0)

### Added

- feat(clone): the folder clone takes a host, and its URL comes from that host's record ([`7e7b953`](https://github.com/JLRoper/agent-worktree-gui/commit/7e7b953f2215e965bcd1bf57c3b8ef8632d2d20b))

### Docs & tests

- docs: render the changelog - 748 releases ([`0d1c7b3`](https://github.com/JLRoper/agent-worktree-gui/commit/0d1c7b3ff715891b92ba617618a3bccd237b0c9a))

### Other

- chore: 1.173.0 - the version this landing carries ([`812a010`](https://github.com/JLRoper/agent-worktree-gui/commit/812a010df176209e1f615fabd6b6f2e762205676))

## v1.172.1 — 2026-11-24 · 3 commits

[`7b56a4c`](https://github.com/JLRoper/agent-worktree-gui/commit/7b56a4cefb8e521678c5d431b90c19a854f45c04) · [compare v1.172.0...v1.172.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.172.0...v1.172.1)

### Performance

- perf(state): a floor on how often the board is rebuilt, so a pass cannot rebuild it forever ([`7b56a4c`](https://github.com/JLRoper/agent-worktree-gui/commit/7b56a4cefb8e521678c5d431b90c19a854f45c04))

### Docs & tests

- test(spawn): the reuse policy test names no path on this machine ([`11e23cd`](https://github.com/JLRoper/agent-worktree-gui/commit/11e23cdc60221288619f0f0504e8d5337136b3b8))
- docs: render the changelog - 747 releases ([`e3f294e`](https://github.com/JLRoper/agent-worktree-gui/commit/e3f294edc0c203598cf629bd9f3ba59629c9b397))

## v1.172.0 — 2026-11-24 · 3 commits

[`fb87b4d`](https://github.com/JLRoper/agent-worktree-gui/commit/fb87b4dd3a55bbcf3ac1a1d29d9f8c7b762f0f1c) · [compare v1.171.3...v1.172.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.171.3...v1.172.0)

### Added

- feat(spawn): the three worktree reuse cases, and a landed tree refused by name ([`df5a5fc`](https://github.com/JLRoper/agent-worktree-gui/commit/df5a5fc1ac6987ec5ed8821f0002c4ae9064b33e))

### Docs & tests

- docs: render the changelog - 746 releases ([`c7f6ae4`](https://github.com/JLRoper/agent-worktree-gui/commit/c7f6ae4592451c2c5beb0049196f2db6fb0997fc))

### Other

- chore: 1.172.0 - the version this landing carries ([`fb87b4d`](https://github.com/JLRoper/agent-worktree-gui/commit/fb87b4dd3a55bbcf3ac1a1d29d9f8c7b762f0f1c))

## v1.171.3 — 2026-11-24 · 1 commit

[`7cbf463`](https://github.com/JLRoper/agent-worktree-gui/commit/7cbf463214a30a90caef3758429a43a542be01b4) · [compare v1.170.5...v1.171.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.170.5...v1.171.3)

### Other

- chore: 1.171.2 - the version this landing carries ([`7cbf463`](https://github.com/JLRoper/agent-worktree-gui/commit/7cbf463214a30a90caef3758429a43a542be01b4))

## v1.171.0 — 2026-11-24 · 3 commits

[`cffb0af`](https://github.com/JLRoper/agent-worktree-gui/commit/cffb0af83d455787bba8d4df03e780b4976ff256) · [compare v1.170.3...v1.171.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.170.3...v1.171.0)

### Added

- feat(initiatives): the assistant row asks that assistant about the card's initiative ([`b895c0e`](https://github.com/JLRoper/agent-worktree-gui/commit/b895c0e1bdd582c1c42279dc694bbe297cc930c5))

### Docs & tests

- docs: render the changelog - 743 releases ([`09efd6e`](https://github.com/JLRoper/agent-worktree-gui/commit/09efd6e750672335faa36ddb72e44fff8f60864f))

### Other

- chore: 1.171.0 - the version this landing carries ([`cffb0af`](https://github.com/JLRoper/agent-worktree-gui/commit/cffb0af83d455787bba8d4df03e780b4976ff256))

## v1.170.5 — 2026-11-24 · 2 commits

[`9641ef6`](https://github.com/JLRoper/agent-worktree-gui/commit/9641ef62ddfa8a5965b810546fe29889a2d72b23) · [compare v1.171.0...v1.170.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.171.0...v1.170.5)

### Performance

- perf(queue): one job/row summary per read, not one per assistant ([`9641ef6`](https://github.com/JLRoper/agent-worktree-gui/commit/9641ef62ddfa8a5965b810546fe29889a2d72b23))

### Docs & tests

- docs: render the changelog - 744 releases ([`dd93fed`](https://github.com/JLRoper/agent-worktree-gui/commit/dd93fed115deef15456bbddd5b82fa6f06def10f))

## v1.170.3 — 2026-11-24 · 1 commit

[`ecc44f5`](https://github.com/JLRoper/agent-worktree-gui/commit/ecc44f5ab4707c72fa4da047f9ad4e22b973a3d7) · [compare v1.169.9...v1.170.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.9...v1.170.3)

### Performance

- perf(scan): one context per project, not one per row ([`ecc44f5`](https://github.com/JLRoper/agent-worktree-gui/commit/ecc44f5ab4707c72fa4da047f9ad4e22b973a3d7))

## v1.170.0 — 2026-11-24 · 7 commits

[`a915330`](https://github.com/JLRoper/agent-worktree-gui/commit/a9153308ce7c990ec939d58a5a530a26a9e2f179) · [compare v1.169.8...v1.170.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.8...v1.170.0)

### Added

- feat(initiatives): a note log per initiative, with links as one deduped row ([`1b32306`](https://github.com/JLRoper/agent-worktree-gui/commit/1b3230616217061af805c578e13ee5aa98f9d51b))

### Docs & tests

- docs: render the changelog - 740 releases ([`b08f252`](https://github.com/JLRoper/agent-worktree-gui/commit/b08f25205980f87288660c7c1b2325792000e701))
- docs(report): what the focused set answered - 2,209 passing, 6 failing, 5 of them on main ([`67d4f10`](https://github.com/JLRoper/agent-worktree-gui/commit/67d4f100a5f55ccbb519fb69093e75fb27841470))
- docs(report): the focused set was cancelled, not finished - say so ([`ce03a5c`](https://github.com/JLRoper/agent-worktree-gui/commit/ce03a5ccca79e415aab3c20bebee8c290c5e70b9))
- docs: render the changelog - 740 releases ([`9ee5de8`](https://github.com/JLRoper/agent-worktree-gui/commit/9ee5de8dc8f6f1121a0aee475537430c946d5aaa))
- docs: the note log's shape, and the reasons it has that shape ([`eeb87fe`](https://github.com/JLRoper/agent-worktree-gui/commit/eeb87fea39a7bb66151ef9ec704fa2b44ba00a06))

### Other

- chore: 1.170.0 - the version this landing carries ([`a915330`](https://github.com/JLRoper/agent-worktree-gui/commit/a9153308ce7c990ec939d58a5a530a26a9e2f179))

## v1.169.9 — 2026-11-24 · 2 commits

[`ff9f02f`](https://github.com/JLRoper/agent-worktree-gui/commit/ff9f02f850bf5d01144b0d158d64205c56e140e7) · [compare v1.170.0...v1.169.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.170.0...v1.169.9)

### Performance

- perf(scan): one context per project, not one per row ([`ff9f02f`](https://github.com/JLRoper/agent-worktree-gui/commit/ff9f02f850bf5d01144b0d158d64205c56e140e7))

### Docs & tests

- docs: render the changelog - 741 releases ([`5531067`](https://github.com/JLRoper/agent-worktree-gui/commit/55310674df878d6917daf9135d4e51d1de542838))

## v1.169.8 — 2026-11-24 · 6 commits

[`3f86213`](https://github.com/JLRoper/agent-worktree-gui/commit/3f8621382d3177265dfdc52445be928b8835ab4e) · [compare v1.169.7...v1.169.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.7...v1.169.8)

### Fixed

- fix(console): the corner drag holds the edge the press froze, and the release stops undoing it ([`0494f8d`](https://github.com/JLRoper/agent-worktree-gui/commit/0494f8dd867b44487b73615d3a2642e1751783e6))
- fix(console): the frozen edge is watched every frame, not only on a move ([`2f9f4e1`](https://github.com/JLRoper/agent-worktree-gui/commit/2f9f4e1732b4257c0968aa49d5d5704f46887af5))

### Docs & tests

- docs: render the changelog - 739 releases ([`9b1626f`](https://github.com/JLRoper/agent-worktree-gui/commit/9b1626f8bcf513f3e3c56f87c0496616de2fb478))
- docs(report): the corner drag, read again after the fix - 26 of 32 failing on the pre-fix tree, none on this one ([`a768152`](https://github.com/JLRoper/agent-worktree-gui/commit/a76815251ec523aacde63ab8fa207f4a2cd55835))
- docs(report): what the full sweep answered - 3,690 passing, 18 failing, 17 of them on main ([`4f26a2f`](https://github.com/JLRoper/agent-worktree-gui/commit/4f26a2f3c6827ea2faf2aa341e3f83a6d7818bd3))

### Other

- chore: 1.169.8 - the version this landing carries ([`3f86213`](https://github.com/JLRoper/agent-worktree-gui/commit/3f8621382d3177265dfdc52445be928b8835ab4e))

## v1.169.7 — 2026-11-24 · 2 commits

[`d67e208`](https://github.com/JLRoper/agent-worktree-gui/commit/d67e208ec9412f9ef577d4847ee41d01b5578e7d) · [compare v1.169.6...v1.169.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.6...v1.169.7)

### Performance

- perf(idle): three reads the board repeated on a clock, and a walk it repeated per row ([`d67e208`](https://github.com/JLRoper/agent-worktree-gui/commit/d67e208ec9412f9ef577d4847ee41d01b5578e7d))

### Docs & tests

- docs: render the changelog - 738 releases ([`3ad9e45`](https://github.com/JLRoper/agent-worktree-gui/commit/3ad9e45b35ae51c4eacadbe01e273bc52dd5662b))

## v1.169.6 — 2026-11-24 · 2 commits

[`432af1e`](https://github.com/JLRoper/agent-worktree-gui/commit/432af1ed868d3ebac70dbae8a0d02e55ea3f492c) · [compare v1.169.5...v1.169.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.5...v1.169.6)

### Performance

- perf(sweep): the landing probe stops holding the board, and a size stops being re-measured every 10s ([`432af1e`](https://github.com/JLRoper/agent-worktree-gui/commit/432af1ed868d3ebac70dbae8a0d02e55ea3f492c))

### Docs & tests

- docs: render the changelog - 737 releases ([`8de0f8a`](https://github.com/JLRoper/agent-worktree-gui/commit/8de0f8a4e44f9ae7991aceadf2c2b1d7613831dd))

## v1.169.5 — 2026-11-24 · 3 commits

[`6b56f13`](https://github.com/JLRoper/agent-worktree-gui/commit/6b56f13c19bb2e6baeef98f08ecfbb74774cbf46) · [compare v1.169.4...v1.169.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.4...v1.169.5)

### Docs & tests

- docs: render the changelog - 736 releases ([`c6902c9`](https://github.com/JLRoper/agent-worktree-gui/commit/c6902c93b366141a24545691cce8c5cb4aff13fe))
- test: gate the console corner drag on the live panel, and measure it ([`16b71f8`](https://github.com/JLRoper/agent-worktree-gui/commit/16b71f849b965d22d47d0246524693cc3b2afb24))

### Other

- chore: 1.169.5 - the version this landing carries ([`6b56f13`](https://github.com/JLRoper/agent-worktree-gui/commit/6b56f13c19bb2e6baeef98f08ecfbb74774cbf46))

## v1.169.4 — 2026-11-24 · 4 commits

[`08725ea`](https://github.com/JLRoper/agent-worktree-gui/commit/08725eaf930a8313f399e2725d65ca0e240b722c) · [compare v1.169.2...v1.169.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.2...v1.169.4)

### Docs & tests

- test(clarify): a live gate that raises three real cards and answers each one ([`7525a16`](https://github.com/JLRoper/agent-worktree-gui/commit/7525a16390abb456cea352d59d6fea4a5f210e90))
- docs: render the changelog - 735 releases ([`6a6da6b`](https://github.com/JLRoper/agent-worktree-gui/commit/6a6da6b7da7a3a3f2115e5f08109c1efda4d028c))
- docs(report): the console corner, read as code - one cause behind the glitchy drag ([`166a2d2`](https://github.com/JLRoper/agent-worktree-gui/commit/166a2d2ec281640eb3a3d0e789eea692fe25c55f))

### Other

- chore: 1.169.4 - the version this landing carries ([`08725ea`](https://github.com/JLRoper/agent-worktree-gui/commit/08725eaf930a8313f399e2725d65ca0e240b722c))

## v1.169.2 — 2026-11-24 · 5 commits

[`b0be71b`](https://github.com/JLRoper/agent-worktree-gui/commit/b0be71b9a41fa233c243595b004b5d07a568a731) · [compare v1.169.1...v1.169.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.1...v1.169.2)

### Added

- feat(clarify): classify a card's shape at the seam, and keep it on the record ([`9fdc2a9`](https://github.com/JLRoper/agent-worktree-gui/commit/9fdc2a96c320a1c8bcd7737bbb16b8d70910e4b9))
- feat(clarify): one line on the card, and the four-direction count in the popup ([`58ef976`](https://github.com/JLRoper/agent-worktree-gui/commit/58ef97621d7d17901fc03664f3e8405a1405670e))

### Docs & tests

- docs: render the changelog - 734 releases ([`0d6e944`](https://github.com/JLRoper/agent-worktree-gui/commit/0d6e9441a27726e9e911c87446de34100ae6e505))
- docs: the shape check, the card's line and the count, with the proofs that were run ([`e208375`](https://github.com/JLRoper/agent-worktree-gui/commit/e208375ff0371740e95097b1752b9893c4f407d4))

### Other

- chore: 1.169.2 - the version this landing carries ([`b0be71b`](https://github.com/JLRoper/agent-worktree-gui/commit/b0be71b9a41fa233c243595b004b5d07a568a731))

## v1.169.1 — 2026-11-24 · 6 commits

[`208506b`](https://github.com/JLRoper/agent-worktree-gui/commit/208506bd7c495b492f0d708c99accb465e96bd58) · [compare v1.169.0...v1.169.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.169.0...v1.169.1)

### Docs & tests

- docs: render the changelog - 733 releases ([`414a11c`](https://github.com/JLRoper/agent-worktree-gui/commit/414a11c383a772a7e4a08676a044e9bb9de86ab0))

### Other

- Record the two-half suite numbers in the clarify re-ask landing doc ([`2399651`](https://github.com/JLRoper/agent-worktree-gui/commit/239965148447fd458f02e0be3ba7cdad771d9b66))
- Give the card's secret report a gitignore rule and a gate that agrees ([`40827f7`](https://github.com/JLRoper/agent-worktree-gui/commit/40827f7ab32f61f21d1c9e96cd6ce5e57ebe4b13))
- Quote the card's own anchor in the design's proof section ([`207ca83`](https://github.com/JLRoper/agent-worktree-gui/commit/207ca83de6b2312ac48059a1257bfd5c26f10bcc))
- Make the secret-page rule user-wide, and answer the wake question ([`72d0a08`](https://github.com/JLRoper/agent-worktree-gui/commit/72d0a086947418195cfbd97b264ad95e4326f5ce))
- chore: 1.169.1 - the version this landing carries ([`208506b`](https://github.com/JLRoper/agent-worktree-gui/commit/208506bd7c495b492f0d708c99accb465e96bd58))

## v1.169.0 — 2026-11-24 · 4 commits

[`fbd47ad`](https://github.com/JLRoper/agent-worktree-gui/commit/fbd47adf075e714522b0787b825d1fc7a2121f90) · [compare v1.168.1...v1.169.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.168.1...v1.169.0)

### Docs & tests

- docs: render the changelog - 732 releases ([`5997d92`](https://github.com/JLRoper/agent-worktree-gui/commit/5997d92347dc24349e23ad3f5e1942549a10168a))

### Other

- Re-ask a clarify question you missed from the header popup ([`95a6326`](https://github.com/JLRoper/agent-worktree-gui/commit/95a6326c677fdc63047861b9982db882e59dd881))
- Document the clarify popup's re-ask and the four refusals it can answer with ([`5115474`](https://github.com/JLRoper/agent-worktree-gui/commit/51154740d50cbb4b85cb995b9f898d442e01c1f6))
- Bump to 1.169.0 for the clarify re-ask ([`fbd47ad`](https://github.com/JLRoper/agent-worktree-gui/commit/fbd47adf075e714522b0787b825d1fc7a2121f90))

## v1.168.1 — 2026-11-24 · 2 commits

[`0b8d666`](https://github.com/JLRoper/agent-worktree-gui/commit/0b8d66677cf96d69120af6bc0ec5fadc0e51bde6) · [compare v1.168.0...v1.168.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.168.0...v1.168.1)

### Fixed

- fix: a sent reply leaves no draft in any of the three stores it lives in ([`0b8d666`](https://github.com/JLRoper/agent-worktree-gui/commit/0b8d66677cf96d69120af6bc0ec5fadc0e51bde6))

### Docs & tests

- docs: render the changelog - 731 releases ([`144ca5e`](https://github.com/JLRoper/agent-worktree-gui/commit/144ca5ef7a91414b029c5af05143a00f66a54dd7))

## v1.168.0 — 2026-11-24 · 2 commits

[`5bdba67`](https://github.com/JLRoper/agent-worktree-gui/commit/5bdba67ef5792fe169335c26bcba4f6267e6e08e) · [compare v1.167.0...v1.168.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.167.0...v1.168.0)

### Added

- feat(settings): Ctrl+Shift+S opens the Skills tab in its own search bar ([`5bdba67`](https://github.com/JLRoper/agent-worktree-gui/commit/5bdba67ef5792fe169335c26bcba4f6267e6e08e))

### Docs & tests

- docs: render the changelog - 730 releases ([`8e02029`](https://github.com/JLRoper/agent-worktree-gui/commit/8e02029aef9c6416873937c6207033d37890072b))

## v1.167.0 — 2026-11-24 · 3 commits

[`9509b31`](https://github.com/JLRoper/agent-worktree-gui/commit/9509b31a70b3a65bf3f02da32fdfc4ea88028df7) · [compare v1.166.14...v1.167.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.14...v1.167.0)

### Added

- feat(initiatives): the reader's order saved per press, and an archived view with a search and a restore ([`ddc28d2`](https://github.com/JLRoper/agent-worktree-gui/commit/ddc28d21c475e1d6f3c0f3b89785813f19642820))

### Docs & tests

- docs: render the changelog - 729 releases ([`6d44ab5`](https://github.com/JLRoper/agent-worktree-gui/commit/6d44ab56f3c98839cf916d248d52fe545a4918c6))

### Other

- chore: 1.167.0 - the version this landing carries ([`9509b31`](https://github.com/JLRoper/agent-worktree-gui/commit/9509b31a70b3a65bf3f02da32fdfc4ea88028df7))

## v1.166.14 — 2026-11-24 · 7 commits

[`a177fb2`](https://github.com/JLRoper/agent-worktree-gui/commit/a177fb2def496f6f7a878ebf9c90c5717038187c) · [compare v1.166.13...v1.166.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.13...v1.166.14)

### Performance

- perf(waves): the evidence cache is keyed on the fact that decides each answer ([`4f08a6d`](https://github.com/JLRoper/agent-worktree-gui/commit/4f08a6d1866e207d08d12369b2352fa4becb5675))
- perf(build): stop re-normalising every record for every row ([`a177fb2`](https://github.com/JLRoper/agent-worktree-gui/commit/a177fb2def496f6f7a878ebf9c90c5717038187c))

### Docs & tests

- docs: the row 295 report keeps no run log, so the pushed tree names no path on this machine ([`a89eda8`](https://github.com/JLRoper/agent-worktree-gui/commit/a89eda8768a53a97151c8daea0434540099bcfbc))
- docs: render the changelog - 728 releases ([`ec999b8`](https://github.com/JLRoper/agent-worktree-gui/commit/ec999b8f816a2357c21f0b1a41a1e83f3ed705c2))
- docs: the waves lane profile - the flame view, the keys, the budget and the state frame ([`5f3acf6`](https://github.com/JLRoper/agent-worktree-gui/commit/5f3acf631fcfd10707e2a8a7826e564d808a047c))

### Other

- chore: 1.166.13 - the version this landing carries ([`2107006`](https://github.com/JLRoper/agent-worktree-gui/commit/210700644d21e989e2b85fbed48a07ffd71fb419))
- chore: allowlist the drive-letter fixture a main commit landed ([`fd6fd15`](https://github.com/JLRoper/agent-worktree-gui/commit/fd6fd15824da89d0b88ab7ff171080364e67eca3))

## v1.166.13 — 2026-11-24 · 3 commits

[`0c909ab`](https://github.com/JLRoper/agent-worktree-gui/commit/0c909ab76b88a862c5503664650ac50712a98739) · [compare v1.166.12...v1.166.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.12...v1.166.13)

### Fixed

- fix(initiatives): the chips lead the bar, the description clamps, and the name spans the card ([`7e1ecb2`](https://github.com/JLRoper/agent-worktree-gui/commit/7e1ecb264fdb507f3c1d4ff222cf8efbbb92b950))

### Docs & tests

- docs: render the changelog - 727 releases ([`b2f020b`](https://github.com/JLRoper/agent-worktree-gui/commit/b2f020b01ea0bf6983b7cb6b41976f4399973d0c))

### Other

- chore: 1.166.13 - the version this landing carries ([`0c909ab`](https://github.com/JLRoper/agent-worktree-gui/commit/0c909ab76b88a862c5503664650ac50712a98739))

## v1.166.12 — 2026-11-24 · 3 commits

[`c97b3b6`](https://github.com/JLRoper/agent-worktree-gui/commit/c97b3b661c537728947e8d538e60d27092c01eaf) · [compare v1.166.9...v1.166.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.9...v1.166.12)

### Performance

- perf(snapshot): a read never waits for the board, and the board is built in slices ([`c97b3b6`](https://github.com/JLRoper/agent-worktree-gui/commit/c97b3b661c537728947e8d538e60d27092c01eaf))

### Docs & tests

- docs: the lane report's line numbers are on this branch, above the base ([`9cbe4c6`](https://github.com/JLRoper/agent-worktree-gui/commit/9cbe4c6f92b0d2218ee903edcd781c25fde64e3a))
- docs: render the changelog - 726 releases ([`4c256c7`](https://github.com/JLRoper/agent-worktree-gui/commit/4c256c797f55ed50521a698120ea97656befdc02))

## v1.166.9 — 2026-11-24 · 5 commits

[`d9cfde5`](https://github.com/JLRoper/agent-worktree-gui/commit/d9cfde5a07ceaaf0103513a6e25dade2993d4bcf) · [compare v1.166.8...v1.166.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.8...v1.166.9)

### Fixed

- fix: a SPAWN is refused when another live row holds one of its files ([`980dab8`](https://github.com/JLRoper/agent-worktree-gui/commit/980dab8c1221096803a0362c423907cafb1090a7))

### Docs & tests

- docs: row 286's report records the rebased base run and the unit suite ([`c145dd3`](https://github.com/JLRoper/agent-worktree-gui/commit/c145dd39a9873e79f8a31acd8ccf474ca29558df))
- docs: render the changelog - 725 releases ([`e7d8e28`](https://github.com/JLRoper/agent-worktree-gui/commit/e7d8e2830304de8c69fc414d1c626e8916a33232))
- docs: the lane report - the defect, the predicate, the four proofs and the exception ([`8a80a58`](https://github.com/JLRoper/agent-worktree-gui/commit/8a80a58813834677e3d7f04cdf7ffe835d74feb2))

### Other

- chore: 1.166.9 - the version this landing carries ([`d9cfde5`](https://github.com/JLRoper/agent-worktree-gui/commit/d9cfde5a07ceaaf0103513a6e25dade2993d4bcf))

## v1.166.8 — 2026-11-24 · 4 commits

[`71d3a63`](https://github.com/JLRoper/agent-worktree-gui/commit/71d3a63ee8b9fc18f2bdff8e7e4a07d5b6861e04) · [compare v1.166.7...v1.166.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.7...v1.166.8)

### Fixed

- fix: an approval is drawn by the turn in every fold, and an expired one keeps what it asked ([`f076a3d`](https://github.com/JLRoper/agent-worktree-gui/commit/f076a3dc0dbb2d9290a7f218785f49a706b73681))

### Docs & tests

- docs: render the changelog - 724 releases ([`a0228e5`](https://github.com/JLRoper/agent-worktree-gui/commit/a0228e5960dcd70770d0b4a6796ee81246166635))
- docs: row 286's report - the base comparison, the gate and the suite ([`9a1193a`](https://github.com/JLRoper/agent-worktree-gui/commit/9a1193a92d5f733014efe76885944384d8fb7272))

### Other

- chore: 1.166.8 - the version this landing carries ([`71d3a63`](https://github.com/JLRoper/agent-worktree-gui/commit/71d3a63ee8b9fc18f2bdff8e7e4a07d5b6861e04))

## v1.166.7 — 2026-11-24 · 3 commits

[`0eec1e5`](https://github.com/JLRoper/agent-worktree-gui/commit/0eec1e5d6699a63aa240d930804c9ce5640a86d9) · [compare v1.166.6...v1.166.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.6...v1.166.7)

### Fixed

- fix: a minimized thinking row shows only its first paragraph, then four dots ([`1a132c0`](https://github.com/JLRoper/agent-worktree-gui/commit/1a132c0e0cb3d8fc37f10b376eadc52e99bb6e7c))

### Docs & tests

- docs: render the changelog - 723 releases ([`7ca1859`](https://github.com/JLRoper/agent-worktree-gui/commit/7ca18596c35d84efad348e3918401dcc01898576))

### Other

- chore: 1.166.7 - the version this landing carries ([`0eec1e5`](https://github.com/JLRoper/agent-worktree-gui/commit/0eec1e5d6699a63aa240d930804c9ce5640a86d9))

## v1.166.6 — 2026-11-24 · 5 commits

[`d894529`](https://github.com/JLRoper/agent-worktree-gui/commit/d8945291547506060f07e4247c5c9af75c13fa49) · [compare v1.166.5...v1.166.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.5...v1.166.6)

### Fixed

- fix(waves): a lane bar fills its section, opens its task, and names its owner ([`8dc8bb8`](https://github.com/JLRoper/agent-worktree-gui/commit/8dc8bb89f8a038a76239045a2cca0c11c2fc63a6))

### Docs & tests

- docs: render the changelog - 722 releases ([`67bc25d`](https://github.com/JLRoper/agent-worktree-gui/commit/67bc25dd53926700382c1fbf8973634e18838212))

### Other

- Record the shot's name in the run, not a scratch path ([`eef0194`](https://github.com/JLRoper/agent-worktree-gui/commit/eef0194a8e9db5c335d71ab2875fffb34d2ad05d))
- Name the pull request on the report's fact sheet ([`e331a84`](https://github.com/JLRoper/agent-worktree-gui/commit/e331a847772e21bc62ea75e96b4e0edda219a04e))
- chore: 1.166.6 - the version this landing carries ([`d894529`](https://github.com/JLRoper/agent-worktree-gui/commit/d8945291547506060f07e4247c5c9af75c13fa49))

## v1.166.5 — 2026-11-24 · 3 commits

[`fe53a5b`](https://github.com/JLRoper/agent-worktree-gui/commit/fe53a5bf68480bca6e81e639c3f02f717431a6db) · [compare v1.166.4...v1.166.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.4...v1.166.5)

### Fixed

- fix: hide the wave connector inside the current station's disc ([`5c353af`](https://github.com/JLRoper/agent-worktree-gui/commit/5c353af3185a77ff8220cd61ed8e00def9ea7373))

### Docs & tests

- docs: render the changelog - 721 releases ([`50e8836`](https://github.com/JLRoper/agent-worktree-gui/commit/50e88366be7fc97bff48f62c7be87582b035c96f))

### Other

- chore: 1.166.5 - the version this landing carries ([`fe53a5b`](https://github.com/JLRoper/agent-worktree-gui/commit/fe53a5bf68480bca6e81e639c3f02f717431a6db))

## v1.166.4 — 2026-11-24 · 4 commits

[`346e70c`](https://github.com/JLRoper/agent-worktree-gui/commit/346e70c22149becdd36650abfa593ec05b690750) · [compare v1.166.3...v1.166.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.3...v1.166.4)

### Fixed

- fix: a thinking row whose .think-text box is gone gets it back ([`13f966b`](https://github.com/JLRoper/agent-worktree-gui/commit/13f966b9058ff958c0fbc1ab9ecf956308848fbc))
- fix: bound every task row in an initiative card by the card's width ([`346e70c`](https://github.com/JLRoper/agent-worktree-gui/commit/346e70c22149becdd36650abfa593ec05b690750))

### Docs & tests

- docs: render the changelog - 720 releases ([`e90764c`](https://github.com/JLRoper/agent-worktree-gui/commit/e90764ccae50a70dbdfa9580296308799d70dcf3))
- docs: render the changelog - 720 releases ([`6c9d506`](https://github.com/JLRoper/agent-worktree-gui/commit/6c9d5069b4ae55c5dfac6ffd853da7a7c3c61e8a))

## v1.166.3 — 2026-11-24 · 3 commits

[`a14a0ca`](https://github.com/JLRoper/agent-worktree-gui/commit/a14a0ca3e9d85b02d527c53f37cbf01ff715dcd7) · [compare v1.166.1...v1.166.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.1...v1.166.3)

### Fixed

- fix: a thinking row never loses its own first words ([`1df8759`](https://github.com/JLRoper/agent-worktree-gui/commit/1df87596fde4135b9d6759709cb3d438d7defb8d))

### Docs & tests

- docs: render the changelog - 719 releases ([`4d71e83`](https://github.com/JLRoper/agent-worktree-gui/commit/4d71e83cc569e165b36b6669b1427d12f58d590d))

### Other

- chore: 1.166.3 - the version this landing carries ([`a14a0ca`](https://github.com/JLRoper/agent-worktree-gui/commit/a14a0ca3e9d85b02d527c53f37cbf01ff715dcd7))

## v1.166.1 — 2026-11-24 · 6 commits

[`b17d415`](https://github.com/JLRoper/agent-worktree-gui/commit/b17d415fa87e9d2f85912b765db23bd940aa015e) · [compare v1.166.0...v1.166.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.166.0...v1.166.1)

### Fixed

- fix(initiatives): a failing read backs off to one request a minute ([`f15f5f9`](https://github.com/JLRoper/agent-worktree-gui/commit/f15f5f93cd0302363d14e4b01e3e54b3afc50319))

### Docs & tests

- docs: render the changelog - 718 releases ([`ad69507`](https://github.com/JLRoper/agent-worktree-gui/commit/ad6950769a7d828a163ab550961fcd2ea4054de3))
- docs: row 279's report - 144 GETs in a failing window on the base, 4 on this branch ([`c20e67a`](https://github.com/JLRoper/agent-worktree-gui/commit/c20e67a481e3b340ccbc1e1c34c916e8c7d9f91a))

### Other

- The corner's gate reads the clipped console too, and proves its sandbox exits ([`a8138b4`](https://github.com/JLRoper/agent-worktree-gui/commit/a8138b4a3b4d77184dcb4e38310cdcaafe18f3f0))
- The full suite's numbers, and why none of its 22 reds is this branch's ([`dc86f6b`](https://github.com/JLRoper/agent-worktree-gui/commit/dc86f6ba927ec44ddd0c3e234a6d03a7f835f53b))
- chore: 1.166.1 - the version this landing carries ([`b17d415`](https://github.com/JLRoper/agent-worktree-gui/commit/b17d415fa87e9d2f85912b765db23bd940aa015e))

## v1.166.0 — 2026-11-23 · 5 commits

[`a705a4c`](https://github.com/JLRoper/agent-worktree-gui/commit/a705a4c34aa57f0127e77cf0dcc5801101e5359d) · [compare v1.165.2...v1.166.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.165.2...v1.166.0)

### Docs & tests

- docs: row 278's report records the full suite and the pane's own gate ([`e3063ab`](https://github.com/JLRoper/agent-worktree-gui/commit/e3063ab10ca64825aee6591a08447ca1d11cdfd1))
- docs: row 278's report wraps its long cells ([`592e124`](https://github.com/JLRoper/agent-worktree-gui/commit/592e124388f8e77b96df5a9b708a2ea2fb4026de))
- docs: render the changelog - 717 releases ([`f8128b9`](https://github.com/JLRoper/agent-worktree-gui/commit/f8128b92515aa8698bbe95b6e6f58e964cf29d74))

### Other

- Give the console corner one owner, and stand the page's tail pin down under a drag ([`65b1ba7`](https://github.com/JLRoper/agent-worktree-gui/commit/65b1ba7c504db157d94ee1fd03953376fe3a4c15))
- chore: 1.166.0 - the version this landing carries ([`a705a4c`](https://github.com/JLRoper/agent-worktree-gui/commit/a705a4c34aa57f0127e77cf0dcc5801101e5359d))

## v1.165.2 — 2026-11-24 · 5 commits

[`c8a188c`](https://github.com/JLRoper/agent-worktree-gui/commit/c8a188c63178a2058864ba8018325a903c806ee4) · [compare v1.165.1...v1.165.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.165.1...v1.165.2)

### Fixed

- fix(initiatives): a pane that fits its box is not at the bottom ([`b6ae7f2`](https://github.com/JLRoper/agent-worktree-gui/commit/b6ae7f2351d16a001353d4f7e69555bc823d17fa))

### Docs & tests

- docs: row 277's report records the full suite and the base comparison ([`efa1694`](https://github.com/JLRoper/agent-worktree-gui/commit/efa16941ff173be3b32a65f3270cbaa94472a0fe))
- docs: render the changelog - 716 releases ([`fd2f3c7`](https://github.com/JLRoper/agent-worktree-gui/commit/fd2f3c7b9cbcb05a8cfe4150fc2ff8897e986898))
- docs: row 278's report, three cases at two pane widths ([`8bbf69e`](https://github.com/JLRoper/agent-worktree-gui/commit/8bbf69ec08ba1b4133b6786648b24ce33542d8f9))

### Other

- chore: 1.165.2 - the version this landing carries ([`c8a188c`](https://github.com/JLRoper/agent-worktree-gui/commit/c8a188c63178a2058864ba8018325a903c806ee4))

## v1.165.1 — 2026-11-23 · 4 commits

[`d9e9907`](https://github.com/JLRoper/agent-worktree-gui/commit/d9e99074a6065c501958c845f7d508d4a7533f44) · [compare v1.165.0...v1.165.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.165.0...v1.165.1)

### Fixed

- fix: fold the thinking dot's reduced-motion rule into the existing switch, and count six placed kinds ([`13a343f`](https://github.com/JLRoper/agent-worktree-gui/commit/13a343fe23cde3b305885b0716d49171fef59169))
- fix: a clarify question is drawn in the turn output, in every fold, and a timed-out card keeps what it asked ([`c9b4aea`](https://github.com/JLRoper/agent-worktree-gui/commit/c9b4aea8d166200ad8b4ae146dfebfa77e4854a8))

### Docs & tests

- docs: render the changelog - 715 releases ([`8158027`](https://github.com/JLRoper/agent-worktree-gui/commit/8158027f68cf40d5213f6564c8d16cd9471af918))

### Other

- chore: 1.165.1 - the version this landing carries ([`d9e9907`](https://github.com/JLRoper/agent-worktree-gui/commit/d9e99074a6065c501958c845f7d508d4a7533f44))

## v1.165.0 — 2026-11-23 · 2 commits

[`51f8120`](https://github.com/JLRoper/agent-worktree-gui/commit/51f8120b28cd5755a51fc62489fce38cc2317230) · [compare v1.164.1...v1.165.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.164.1...v1.165.0)

### Added

- feat: one console stream - thinking rows, the live mark, no brain pane ([`51f8120`](https://github.com/JLRoper/agent-worktree-gui/commit/51f8120b28cd5755a51fc62489fce38cc2317230))

### Docs & tests

- docs: render the changelog - 714 releases ([`4b1c448`](https://github.com/JLRoper/agent-worktree-gui/commit/4b1c448a061e18049c403d4113a722f6059e4d42))

## v1.164.1 — 2026-11-23 · 4 commits

[`ccb4c0d`](https://github.com/JLRoper/agent-worktree-gui/commit/ccb4c0d3e1f19cae9ab9a47d4335a83e9b410865) · [compare v1.164.0...v1.164.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.164.0...v1.164.1)

### Fixed

- fix(initiatives): the read draws nothing in the meta line while in flight ([`2f5755c`](https://github.com/JLRoper/agent-worktree-gui/commit/2f5755c1380509890a9132cf69a9fd703c4f9f20))

### Docs & tests

- docs: render the changelog - 713 releases ([`0d2c301`](https://github.com/JLRoper/agent-worktree-gui/commit/0d2c301b38a3fdb435dfe11c11138ad13fd6b8bf))
- docs(reports): the meta line's in-flight proof, measured ([`5ea4974`](https://github.com/JLRoper/agent-worktree-gui/commit/5ea4974046b099d03c4aed5e7ef8278abfac0aec))

### Other

- chore: 1.164.1 - the version this landing carries ([`ccb4c0d`](https://github.com/JLRoper/agent-worktree-gui/commit/ccb4c0d3e1f19cae9ab9a47d4335a83e9b410865))

## v1.164.0 — 2026-11-23 · 4 commits

[`79baf61`](https://github.com/JLRoper/agent-worktree-gui/commit/79baf610878e28cb1c71e94f07800be53949638e) · [compare v1.163.0...v1.164.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.163.0...v1.164.0)

### Added

- feat(initiatives): the dots sit on the title, keep still on expand, and can carry a colour ([`c20a5e1`](https://github.com/JLRoper/agent-worktree-gui/commit/c20a5e1d0b1a90e6ab80cf9dd21893a31743370e))

### Docs & tests

- docs(reports): the suite's numbers, and where the pre-existing reds come from ([`28006e3`](https://github.com/JLRoper/agent-worktree-gui/commit/28006e343376660720b9bdb75f5a8c82b431cbdd))
- docs: render the changelog - 712 releases ([`9e14dce`](https://github.com/JLRoper/agent-worktree-gui/commit/9e14dceadff7ad36015e4a7d3bc1cbba003a89e9))

### Other

- chore: 1.164.0 - the version this landing carries ([`79baf61`](https://github.com/JLRoper/agent-worktree-gui/commit/79baf610878e28cb1c71e94f07800be53949638e))

## v1.163.0 — 2026-11-23 · 6 commits

[`7a8144b`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8144bd15f9061a1a5034e7f65a02a4cc889540) · [compare v1.162.8...v1.163.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.8...v1.163.0)

### Docs & tests

- docs: render the changelog - 711 releases ([`1c7ace6`](https://github.com/JLRoper/agent-worktree-gui/commit/1c7ace626250e44862b203c249968e67af7ce18b))
- docs: render the changelog - 711 releases ([`84fbe39`](https://github.com/JLRoper/agent-worktree-gui/commit/84fbe39dc85813bb006c5fb686f235ff75b74b23))
- docs(reports): the container teardown proved against a real daemon ([`55eecc3`](https://github.com/JLRoper/agent-worktree-gui/commit/55eecc3f47d9b628af7f958c201b693efca9ddac))
- test: build the container test's fixture tree from parts ([`6dd0f2b`](https://github.com/JLRoper/agent-worktree-gui/commit/6dd0f2b6a99d935036ef67fa64c6fb82a6b9eaee))

### Other

- Make container cleanup part of the panel: labels, teardown, action, close gate ([`6adaf61`](https://github.com/JLRoper/agent-worktree-gui/commit/6adaf61ad253c85d91662313442d343b67567cc8))
- chore: 1.163.0 - the version this landing carries ([`7a8144b`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8144bd15f9061a1a5034e7f65a02a4cc889540))

## v1.162.8 — 2026-11-23 · 7 commits

[`f2f33ad`](https://github.com/JLRoper/agent-worktree-gui/commit/f2f33adae501ab7a31595cf700054a1735d814b3) · [compare v1.162.7...v1.162.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.7...v1.162.8)

### Docs & tests

- docs(reports): the pane's card count and the first-load timing, as the run measured them ([`c523714`](https://github.com/JLRoper/agent-worktree-gui/commit/c523714df80452ee82f32bba60b5c5850c7194e6))
- docs(reports): the final-tip numbers after the rebase onto the read cache ([`9441065`](https://github.com/JLRoper/agent-worktree-gui/commit/9441065012c3be68af55bf588a916e566d06ddf6))
- docs: render the changelog - 710 releases ([`2fb45c0`](https://github.com/JLRoper/agent-worktree-gui/commit/2fb45c082df342e02b5c1fba9e46a7a40b87e061))

### Other

- Measure one console-heavy turn's stream, frame by frame ([`bfd7fd2`](https://github.com/JLRoper/agent-worktree-gui/commit/bfd7fd29122ebfdbf2fefc6483e9ccd51f215b67))
- Send only the new words of the reasoning preview, not the whole block ([`f478e66`](https://github.com/JLRoper/agent-worktree-gui/commit/f478e66e867aedafb7b71f0efd92fd6f315e64c8))
- Record what the reasoning preview cost before and after the fix ([`9eb1a5e`](https://github.com/JLRoper/agent-worktree-gui/commit/9eb1a5e94806c1bcb14c615347e9bb1181e27b93))
- chore: 1.162.8 - the version this landing carries ([`f2f33ad`](https://github.com/JLRoper/agent-worktree-gui/commit/f2f33adae501ab7a31595cf700054a1735d814b3))

## v1.162.7 — 2026-11-23 · 4 commits

[`fab6587`](https://github.com/JLRoper/agent-worktree-gui/commit/fab65878e5d3f8370cfc76fc4511b0016659eeee) · [compare v1.162.6...v1.162.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.6...v1.162.7)

### Performance

- perf(initiatives): read only the wave evidence a gate in the answer consumes ([`d7ef2e1`](https://github.com/JLRoper/agent-worktree-gui/commit/d7ef2e1d6dfe484565d9157ed2bdf19d88e1991e))

### Docs & tests

- docs: render the changelog - 709 releases ([`b35bc60`](https://github.com/JLRoper/agent-worktree-gui/commit/b35bc6048c56828ad1f3dd047606c4ad7ebfe865))
- docs(reports): the initiatives read timed seam by seam, before and after ([`aec95a8`](https://github.com/JLRoper/agent-worktree-gui/commit/aec95a850c0e36a1f709d2fc11f0d49865935c9a))

### Other

- chore: 1.162.7 - the version this landing carries ([`fab6587`](https://github.com/JLRoper/agent-worktree-gui/commit/fab65878e5d3f8370cfc76fc4511b0016659eeee))

## v1.162.6 — 2026-11-23 · 2 commits

[`161b1fd`](https://github.com/JLRoper/agent-worktree-gui/commit/161b1fd5e48d4e5db3dd0f782f53797f27534402) · [compare v1.162.5...v1.162.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.5...v1.162.6)

### Performance

- perf(initiatives): the read answers at once and rebuilds behind the reader ([`161b1fd`](https://github.com/JLRoper/agent-worktree-gui/commit/161b1fd5e48d4e5db3dd0f782f53797f27534402))

### Docs & tests

- docs: render the changelog - 708 releases ([`7e60ff6`](https://github.com/JLRoper/agent-worktree-gui/commit/7e60ff6d063a0fcceea1a6b8d6ca41c7bf5e2efe))

## v1.162.5 — 2026-11-23 · 3 commits

[`a597c16`](https://github.com/JLRoper/agent-worktree-gui/commit/a597c16d8647d19da8948024a760a2e17017bb53) · [compare v1.162.3...v1.162.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.3...v1.162.5)

### Docs & tests

- docs: render the changelog - 707 releases ([`448a417`](https://github.com/JLRoper/agent-worktree-gui/commit/448a41770660491c91c55f48490074cd6b65cf6b))
- docs: render the changelog - 707 releases ([`af3aea8`](https://github.com/JLRoper/agent-worktree-gui/commit/af3aea8b3e0706b724dade97b038b51ccfcfe12d))

### Other

- chore: 1.162.5 - the version this landing carries ([`a597c16`](https://github.com/JLRoper/agent-worktree-gui/commit/a597c16d8647d19da8948024a760a2e17017bb53))

## v1.162.3 — 2026-11-23 · 5 commits

[`2756c2f`](https://github.com/JLRoper/agent-worktree-gui/commit/2756c2fbb4b21e1dacbbf4c561d0239057254d2b) · [compare v1.162.2...v1.162.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.2...v1.162.3)

### Docs & tests

- docs(reports): file the three review PRs as the next wave's members ([`b209abf`](https://github.com/JLRoper/agent-worktree-gui/commit/b209abf4e9be91a6fd56193846274b101226a32b))
- docs: render the changelog - 706 releases ([`182a366`](https://github.com/JLRoper/agent-worktree-gui/commit/182a36692239e564b9dd8621e2d6056eda448b64))
- docs: render the changelog - 706 releases ([`0b57071`](https://github.com/JLRoper/agent-worktree-gui/commit/0b5707108f5a05f215bec131ce12b1eaefb73cdc))
- docs(reports): record the second cap eviction that emptied W1 after the landing ([`72e5ac2`](https://github.com/JLRoper/agent-worktree-gui/commit/72e5ac26812f4280458f9bff8113a18cfcdad1eb))

### Other

- chore: 1.162.3 - the version this landing carries ([`2756c2f`](https://github.com/JLRoper/agent-worktree-gui/commit/2756c2fbb4b21e1dacbbf4c561d0239057254d2b))

## v1.162.2 — 2026-11-23 · 5 commits

[`dadcc09`](https://github.com/JLRoper/agent-worktree-gui/commit/dadcc09578ceb88b61737d53b56c2f390e46a633) · [compare v1.162.1...v1.162.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.1...v1.162.2)

### Docs & tests

- docs: the report carries the version this landing takes ([`4066847`](https://github.com/JLRoper/agent-worktree-gui/commit/4066847e73314b5d376c5d19b53315394e45c92f))
- docs: render the changelog - 705 releases ([`0c78519`](https://github.com/JLRoper/agent-worktree-gui/commit/0c78519edccd3e78506bb4603af07117d6f85b58))
- docs(reports): record the pre-initiatives SSO initiative with its waves and nine items ([`0662836`](https://github.com/JLRoper/agent-worktree-gui/commit/0662836ff7cf23669ca2c25298b84245236420a2))
- docs(reports): correct the item count after the panel's cap evicted row 293 ([`14e6fef`](https://github.com/JLRoper/agent-worktree-gui/commit/14e6fefe24601f9df03a05cb668176065079d211))

### Other

- chore: 1.162.2 - the version this landing carries ([`dadcc09`](https://github.com/JLRoper/agent-worktree-gui/commit/dadcc09578ceb88b61737d53b56c2f390e46a633))

## v1.162.1 — 2026-11-23 · 7 commits

[`69375f5`](https://github.com/JLRoper/agent-worktree-gui/commit/69375f58e5b095ef0b3c998dcc382b70f8ebf579) · [compare v1.162.0...v1.162.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.162.0...v1.162.1)

### Fixed

- fix(stream): a push with no tab attached still decorates the rows ([`a8569ca`](https://github.com/JLRoper/agent-worktree-gui/commit/a8569ca03c713e4e721b5441954585a92a398402))

### Performance

- perf(stream): a push carries what changed, not the whole board ([`76c49ab`](https://github.com/JLRoper/agent-worktree-gui/commit/76c49ab22ff7b755a49ec4c397d7fa8c5454a6fc))

### Docs & tests

- docs: render the changelog - 704 releases ([`1334d43`](https://github.com/JLRoper/agent-worktree-gui/commit/1334d430291ec9563bf0aa91c9e6fde5827d0b52))
- test: the stream harness declares itself and is runnable by name ([`e7d6695`](https://github.com/JLRoper/agent-worktree-gui/commit/e7d6695873dfaa3c66cf74d668270cd02649fe95))
- docs: the stream measurement, the cut, and the same numbers after it ([`ea68911`](https://github.com/JLRoper/agent-worktree-gui/commit/ea68911e917ededa515ad08315aaa07eb7fdc0ae))
- docs: the suite's own findings in the report ([`5aee49a`](https://github.com/JLRoper/agent-worktree-gui/commit/5aee49ae0213b5b72b0585caab95e8b5330dbca1))

### Other

- chore: 1.162.1 - the version this landing carries ([`69375f5`](https://github.com/JLRoper/agent-worktree-gui/commit/69375f58e5b095ef0b3c998dcc382b70f8ebf579))

## v1.162.0 — 2026-11-23 · 3 commits

[`00d7c4a`](https://github.com/JLRoper/agent-worktree-gui/commit/00d7c4a370fa90e6ae18139670363bed8f8b6b33) · [compare v1.161.6...v1.162.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.161.6...v1.162.0)

### Added

- feat(console): say the gateway wait in the body, with its age ([`04406af`](https://github.com/JLRoper/agent-worktree-gui/commit/04406af5d9f3a3c870cac773b02f86a0bcb49b57))

### Docs & tests

- docs: render the changelog - 703 releases ([`abde8ed`](https://github.com/JLRoper/agent-worktree-gui/commit/abde8ed615fcde185fcf91d970913891a4e6bbca))

### Other

- chore: 1.162.0 - the version this landing carries ([`00d7c4a`](https://github.com/JLRoper/agent-worktree-gui/commit/00d7c4a370fa90e6ae18139670363bed8f8b6b33))

## v1.161.6 — 2026-11-23 · 3 commits

[`13b7c05`](https://github.com/JLRoper/agent-worktree-gui/commit/13b7c05710d9307ad50813e8e3d16421d5c8b42a) · [compare v1.161.1...v1.161.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.161.1...v1.161.6)

### Added

- feat(panel): a compacting run says so instead of "no events yet" ([`1dfc814`](https://github.com/JLRoper/agent-worktree-gui/commit/1dfc8141deec860dd22d47cce829941d16da2592))

### Docs & tests

- docs: render the changelog - 702 releases ([`aea7048`](https://github.com/JLRoper/agent-worktree-gui/commit/aea704865c17f34d63a68b497b2b06cbf37abd35))

### Other

- chore: 1.161.6 - the version this landing carries ([`13b7c05`](https://github.com/JLRoper/agent-worktree-gui/commit/13b7c05710d9307ad50813e8e3d16421d5c8b42a))

## v1.161.1 — 2026-11-23 · 4 commits

[`80252ec`](https://github.com/JLRoper/agent-worktree-gui/commit/80252ec251d8ea1affcd0890432a793b9e11fb0e) · [compare v1.161.0...v1.161.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.161.0...v1.161.1)

### Added

- feat(queue): the edit patch takes wave, so a card can join one ([`80252ec`](https://github.com/JLRoper/agent-worktree-gui/commit/80252ec251d8ea1affcd0890432a793b9e11fb0e))

### Docs & tests

- test: reports-route reads the assistant roster where it moved ([`7500d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/7500d6ebb1382831cd54ab14b61064d0eff7ee95))
- docs: the landing note's measured counts, and the gate reading the roster's new home ([`c0b2f7d`](https://github.com/JLRoper/agent-worktree-gui/commit/c0b2f7d795f70f568bd0173e91f10e4e4ce00d18))
- docs: render the changelog - 701 releases ([`f691aca`](https://github.com/JLRoper/agent-worktree-gui/commit/f691acaf3d4b8a1eceb948741875ac9d59ed3531))

## v1.161.0 — 2026-11-23 · 5 commits

[`4ec29b6`](https://github.com/JLRoper/agent-worktree-gui/commit/4ec29b6dd7f497a701baa30323e22e9c654cd6d3) · [compare v1.160.0...v1.161.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.160.0...v1.161.0)

### Added

- feat(waves): file-exists reads the member's tree, else its landing commit ([`6dfe641`](https://github.com/JLRoper/agent-worktree-gui/commit/6dfe64172c7536df619205d588c1163b0d796615))

### Docs & tests

- docs: render the changelog - 700 releases ([`6743f08`](https://github.com/JLRoper/agent-worktree-gui/commit/6743f08916f86e811064c0cb60eb0d020e4a7779))
- test(waves): the file-exists gate's acceptance, red before the read exists ([`afcd469`](https://github.com/JLRoper/agent-worktree-gui/commit/afcd469903803ca38e72c6da2505fbcdb27a7974))
- test: read the assistant and the remote-write cards where they moved ([`993dd46`](https://github.com/JLRoper/agent-worktree-gui/commit/993dd46f2bedf410d0ec6dcac023345f490bf251))

### Other

- chore: 1.161.0 - the version this landing carries ([`4ec29b6`](https://github.com/JLRoper/agent-worktree-gui/commit/4ec29b6dd7f497a701baa30323e22e9c654cd6d3))

## v1.160.0 — 2026-11-23 · 3 commits

[`dc3b50e`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3b50ec6986c0de221dbf3257af8acb0d73508c) · [compare v1.159.2...v1.160.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.159.2...v1.160.0)

### Added

- feat(waves): a wave advances when its tasks finish, one advance per settle ([`4754e06`](https://github.com/JLRoper/agent-worktree-gui/commit/4754e0620c10d6206962b6cdf0b57dad4350cda3))

### Docs & tests

- docs: render the changelog - 699 releases ([`5169716`](https://github.com/JLRoper/agent-worktree-gui/commit/5169716081e66c07ba144c7da2ca0b5419e4daa5))

### Other

- chore: 1.160.0 - the version this landing carries ([`dc3b50e`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3b50ec6986c0de221dbf3257af8acb0d73508c))

## v1.159.2 — 2026-11-23 · 2 commits

[`55a8843`](https://github.com/JLRoper/agent-worktree-gui/commit/55a884395a9c07283a85082b6cadda936d28c666) · [compare v1.159.1...v1.159.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.159.1...v1.159.2)

### Performance

- perf: no full snapshot is built while the boot pass runs, and the board frame is cached ([`55a8843`](https://github.com/JLRoper/agent-worktree-gui/commit/55a884395a9c07283a85082b6cadda936d28c666))

### Docs & tests

- docs: render the changelog - 698 releases ([`57634aa`](https://github.com/JLRoper/agent-worktree-gui/commit/57634aa172d3e8ed22f52a91368162a7b1db6751))

## v1.159.1 — 2026-11-23 · 5 commits

[`27f020e`](https://github.com/JLRoper/agent-worktree-gui/commit/27f020eaea576d44620fc87d4fc68cc5f9a25a25) · [compare v1.159.0...v1.159.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.159.0...v1.159.1)

### Fixed

- fix(initiatives): keep the reader's place when the pane repaints from its poll ([`6ddf740`](https://github.com/JLRoper/agent-worktree-gui/commit/6ddf7409e191fafd57e88fca00ac64bcd7661299))

### Docs & tests

- docs: render the changelog - 697 releases ([`35bd36a`](https://github.com/JLRoper/agent-worktree-gui/commit/35bd36ae9d006d30dc43103787d6de05d43d047e))
- docs(reports): the pane's creep measured at 250 ms, the mechanism, the gate ([`c40e571`](https://github.com/JLRoper/agent-worktree-gui/commit/c40e5714280ff40256d88c0bae20077300fb82df))
- docs(reports): the creep tables re-measured on the rebased tree ([`0cfef0b`](https://github.com/JLRoper/agent-worktree-gui/commit/0cfef0b761feee867017229ef6c32238b7f077cb))

### Other

- chore: 1.159.1 - the version this landing carries ([`27f020e`](https://github.com/JLRoper/agent-worktree-gui/commit/27f020eaea576d44620fc87d4fc68cc5f9a25a25))

## v1.159.0 — 2026-11-23 · 2 commits

[`7bba14c`](https://github.com/JLRoper/agent-worktree-gui/commit/7bba14ced9e13a2610ed006a7dfbc65566c94a5b) · [compare v1.158.2...v1.159.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.158.2...v1.159.0)

### Docs & tests

- docs: render the changelog - 696 releases ([`96a2987`](https://github.com/JLRoper/agent-worktree-gui/commit/96a2987751654a92ae01227956e68072c5b4ee83))

### Other

- reports: a wave task row's reports chip, and the two routes behind it ([`7bba14c`](https://github.com/JLRoper/agent-worktree-gui/commit/7bba14ced9e13a2610ed006a7dfbc65566c94a5b))

## v1.158.2 — 2026-11-23 · 4 commits

[`58c4af2`](https://github.com/JLRoper/agent-worktree-gui/commit/58c4af2e6a9847b1d57e5b506e28eb0762bb503d) · [compare v1.158.0...v1.158.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.158.0...v1.158.2)

### Performance

- perf: the board frame and a cached snapshot string ([`5e482fd`](https://github.com/JLRoper/agent-worktree-gui/commit/5e482fd4d393f3a60c16c6b20a3970e660d7a97b))
- perf(page): paint from the board frame before the full snapshot arrives ([`13f6848`](https://github.com/JLRoper/agent-worktree-gui/commit/13f6848a9ece5577bd902166e9d681eeb4f6f8b1))

### Docs & tests

- docs: render the changelog - 695 releases ([`929261e`](https://github.com/JLRoper/agent-worktree-gui/commit/929261e5032979e682e5fbcca112081944c2c67e))

### Other

- chore: 1.158.2 - the version this landing carries ([`58c4af2`](https://github.com/JLRoper/agent-worktree-gui/commit/58c4af2e6a9847b1d57e5b506e28eb0762bb503d))

## v1.158.0 — 2026-11-23 · 2 commits

[`9155505`](https://github.com/JLRoper/agent-worktree-gui/commit/91555054cbe62ab5bc10be75121a4b6b4eeda116) · [compare v1.157.12...v1.158.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.12...v1.158.0)

### Docs & tests

- docs: render the changelog - 694 releases ([`7607274`](https://github.com/JLRoper/agent-worktree-gui/commit/76072744f2f0b6708d1943d5954b593ee21165e6))

### Other

- waves: create, edit, reorder and delete a wave through the panel (#860) ([`9155505`](https://github.com/JLRoper/agent-worktree-gui/commit/91555054cbe62ab5bc10be75121a4b6b4eeda116))

## v1.157.12 — 2026-11-23 · 3 commits

[`f9edcf6`](https://github.com/JLRoper/agent-worktree-gui/commit/f9edcf64c1fe0a441b0ef9c9ed4ce2ba75389c44) · [compare v1.157.11...v1.157.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.11...v1.157.12)

### Fixed

- fix: a project's meta keeps its own queue slot, so a pass never reads it inline ([`8b50522`](https://github.com/JLRoper/agent-worktree-gui/commit/8b50522ca45646d1b43e54a394462d1a3d5c1773))

### Docs & tests

- docs: render the changelog - 693 releases ([`f0a9535`](https://github.com/JLRoper/agent-worktree-gui/commit/f0a953525def76796fe5038f552ee4acb90f8acf))

### Other

- chore: 1.157.12 - the version this landing carries ([`f9edcf6`](https://github.com/JLRoper/agent-worktree-gui/commit/f9edcf64c1fe0a441b0ef9c9ed4ce2ba75389c44))

## v1.157.11 — 2026-11-23 · 8 commits

[`8427a71`](https://github.com/JLRoper/agent-worktree-gui/commit/8427a717679eed024c8935b0a3eb575330e73e37) · [compare v1.157.10...v1.157.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.10...v1.157.11)

### Fixed

- fix(docs): a report page can no longer be left behind unnoticed ([`d140cd8`](https://github.com/JLRoper/agent-worktree-gui/commit/d140cd8b6fa9505fff620590de828909ed732289))

### Performance

- perf: the boot spends two fewer git spawns per project and none on the board ([`f55d56a`](https://github.com/JLRoper/agent-worktree-gui/commit/f55d56aba9f50c2b64caccfa6e2051af2760205e))

### Docs & tests

- docs(reports): the proof home's own script, so the reproduce steps start where the run did ([`b5131a6`](https://github.com/JLRoper/agent-worktree-gui/commit/b5131a6fbc6829fce6600e00c2c7661460e0a19b))
- docs(design): the wave write route, designed against the slice that reads waves and writes none ([`8fb30a6`](https://github.com/JLRoper/agent-worktree-gui/commit/8fb30a6983def9cc30069513cd1f31c6a6a420a7))
- docs(reports): what happened to the original implementation - the code intact, one page lost ([`f44791c`](https://github.com/JLRoper/agent-worktree-gui/commit/f44791c6dfd9b805b629d4cc98ada6642ade7622))
- docs: render the changelog - 692 releases ([`100deeb`](https://github.com/JLRoper/agent-worktree-gui/commit/100deeb092bf611396af44c7dda5cc6b59255ca0))

### Other

- chore: the gates and the focused set re-run on the rebased tree ([`1eb4a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/1eb4a5ad84860d621c3f0e04bed02a6cae3c2271))
- chore: 1.157.11 - the version this landing carries ([`8427a71`](https://github.com/JLRoper/agent-worktree-gui/commit/8427a717679eed024c8935b0a3eb575330e73e37))

## v1.157.10 — 2026-11-22 · 4 commits

[`cac4fd4`](https://github.com/JLRoper/agent-worktree-gui/commit/cac4fd482ba161ded486bfb827f83cc71f9297aa) · [compare v1.157.9...v1.157.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.9...v1.157.10)

### Fixed

- fix(initiatives): the closing note is a note, and at a wide pane it stands beside the lanes ([`30aa8bd`](https://github.com/JLRoper/agent-worktree-gui/commit/30aa8bd1d51eeffa2db04dd2b8636eddbce9c602))

### Docs & tests

- docs: render the changelog - 691 releases ([`cf72e29`](https://github.com/JLRoper/agent-worktree-gui/commit/cf72e299f86f7701bb066dc574707dc027c62b32))
- docs(reports): the Route proved against THE SKETCH on an initiative with waves ([`cf4b506`](https://github.com/JLRoper/agent-worktree-gui/commit/cf4b506c9e9bd5bfd244e7d2936e0129a93c6718))

### Other

- chore: 1.157.10 - the landing note, the gate list, and no folder on this machine in the tree ([`cac4fd4`](https://github.com/JLRoper/agent-worktree-gui/commit/cac4fd482ba161ded486bfb827f83cc71f9297aa))

## v1.157.9 — 2026-11-22 · 3 commits

[`6588a2c`](https://github.com/JLRoper/agent-worktree-gui/commit/6588a2c6d796385e986aefb21ec6763b1bdf352e) · [compare v1.157.7...v1.157.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.7...v1.157.9)

### Performance

- perf: a boot reads rows before the remote answers, and at fast depth ([`ed29a2a`](https://github.com/JLRoper/agent-worktree-gui/commit/ed29a2a6306136889d0148f87e6dc1a24be12226))

### Docs & tests

- docs: render the changelog - 690 releases ([`7354346`](https://github.com/JLRoper/agent-worktree-gui/commit/735434649cf5f12ff729eb32132125b63d9e2814))

### Other

- chore: 1.157.9 - the version this landing carries ([`6588a2c`](https://github.com/JLRoper/agent-worktree-gui/commit/6588a2c6d796385e986aefb21ec6763b1bdf352e))

## v1.157.7 — 2026-11-22 · 4 commits

[`fcfc063`](https://github.com/JLRoper/agent-worktree-gui/commit/fcfc06376844c9ebdabd3a3a4ec27a203944222a) · [compare v1.157.6...v1.157.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.6...v1.157.7)

### Fixed

- fix(clarify): the answer is written to the row that asked, not lost to the settle ([`7bbff4e`](https://github.com/JLRoper/agent-worktree-gui/commit/7bbff4eb099356d62f5c06333990a18cd37077d4))

### Docs & tests

- docs: the landing note cites the scroll gate's geometry at the lines it lives on ([`b9a4819`](https://github.com/JLRoper/agent-worktree-gui/commit/b9a48198a0ce3fa9a6d4d672e8e82b33a1937668))
- docs: render the changelog - 689 releases ([`0ffebed`](https://github.com/JLRoper/agent-worktree-gui/commit/0ffebed59434464e9861def2a5f244bb9d88454e))

### Other

- chore: 1.157.7 - the version this landing carries ([`fcfc063`](https://github.com/JLRoper/agent-worktree-gui/commit/fcfc06376844c9ebdabd3a3a4ec27a203944222a))

## v1.157.6 — 2026-11-22 · 5 commits

[`dbdf897`](https://github.com/JLRoper/agent-worktree-gui/commit/dbdf89753738de90d2ae17a0ab931437dcbdbeff) · [compare v1.157.5...v1.157.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.5...v1.157.6)

### Fixed

- fix(initiatives): the scroll gate asks for the reachable bottom ([`9cc5d2d`](https://github.com/JLRoper/agent-worktree-gui/commit/9cc5d2db763f213bd5008681101f53c87d6267dc))
- fix(initiatives): one folded edge, ink-2 preview, four actions on one row ([`0a9a5bf`](https://github.com/JLRoper/agent-worktree-gui/commit/0a9a5bf19c59fbf080d2fd8741cdd4fc7fd9b483))

### Docs & tests

- docs: render the changelog - 688 releases ([`eb7b889`](https://github.com/JLRoper/agent-worktree-gui/commit/eb7b889e9a0a2915696553375cdc79fa6fdef31e))
- test(initiatives): the sample enters the folded row, its hover and the lane ([`74357f2`](https://github.com/JLRoper/agent-worktree-gui/commit/74357f2ef8ae50ef45d054db066ac480aac9e904))

### Other

- chore: 1.157.6 - the after-review landing, its gate list and captures ([`dbdf897`](https://github.com/JLRoper/agent-worktree-gui/commit/dbdf89753738de90d2ae17a0ab931437dcbdbeff))

## v1.157.5 — 2026-11-22 · 4 commits

[`6645ac2`](https://github.com/JLRoper/agent-worktree-gui/commit/6645ac2888de02e0b4798a930d3713b7265d2ef7) · [compare v1.157.4...v1.157.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.4...v1.157.5)

### Docs & tests

- docs(reports): name the run's scratch dir, not this host ([`7d008e2`](https://github.com/JLRoper/agent-worktree-gui/commit/7d008e2ee8f3f0fe50ed5f9131a52c29c334b483))
- docs: render the changelog - 687 releases ([`ef14eea`](https://github.com/JLRoper/agent-worktree-gui/commit/ef14eead33d990267c166ac09ade8da4d0facaee))
- docs(reports): rebuild the Route implementation report, and commit it this time ([`b94df84`](https://github.com/JLRoper/agent-worktree-gui/commit/b94df84a359b033e1efaccc5f57d6891b52a4381))

### Other

- chore: 1.157.5 - the version this landing carries ([`6645ac2`](https://github.com/JLRoper/agent-worktree-gui/commit/6645ac2888de02e0b4798a930d3713b7265d2ef7))

## v1.157.4 — 2026-11-22 · 4 commits

[`79d4f46`](https://github.com/JLRoper/agent-worktree-gui/commit/79d4f46c6b1d610e92bb801bb56bae9a0eb179f7) · [compare v1.157.3...v1.157.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.3...v1.157.4)

### Docs & tests

- docs: render the changelog - 686 releases ([`da17dce`](https://github.com/JLRoper/agent-worktree-gui/commit/da17dcee2ee7371a27b314058d534f4c6154e703))
- docs: render the changelog - 686 releases ([`d0df8ca`](https://github.com/JLRoper/agent-worktree-gui/commit/d0df8ca2b80ccb2cfd9a0395e14f16e04f47d4a7))
- docs(reports): the Initiatives tab as shipped, after-review ([`087020a`](https://github.com/JLRoper/agent-worktree-gui/commit/087020aeab26845df6044d58ba69095187869019))

### Other

- chore: 1.157.4 - the version this landing carries ([`79d4f46`](https://github.com/JLRoper/agent-worktree-gui/commit/79d4f46c6b1d610e92bb801bb56bae9a0eb179f7))

## v1.157.3 — 2026-11-22 · 4 commits

[`ccfaacb`](https://github.com/JLRoper/agent-worktree-gui/commit/ccfaacb7f9909c8dc87624796fbf316933fda643) · [compare v1.157.2...v1.157.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.2...v1.157.3)

### Added

- feat(initiatives): the tab as The Route, on round B's token layer ([`01c22b3`](https://github.com/JLRoper/agent-worktree-gui/commit/01c22b3f1c961d59cc4d0a84e5085a184bda9ed6))

### Docs & tests

- docs: render the changelog - 685 releases ([`8f0a0b5`](https://github.com/JLRoper/agent-worktree-gui/commit/8f0a0b505278803389e4580415f276f8e1dfc279))
- docs: render the changelog - 685 releases ([`c269259`](https://github.com/JLRoper/agent-worktree-gui/commit/c269259883a1029209d1a2936e708302a2e8aed7))

### Other

- chore: 1.157.3 - the version this landing carries ([`ccfaacb`](https://github.com/JLRoper/agent-worktree-gui/commit/ccfaacb7f9909c8dc87624796fbf316933fda643))

## v1.157.2 — 2026-11-22 · 4 commits

[`8969cb4`](https://github.com/JLRoper/agent-worktree-gui/commit/8969cb4b6a2a06d57a80abcc2c8f6449da2d259f) · [compare v1.157.1...v1.157.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.1...v1.157.2)

### Docs & tests

- docs: the report names the base it was measured on ([`40b3cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/40b3cb53c683bc6f76315512769f58ddcf186fd7))
- docs: render the changelog - 684 releases ([`86bea38`](https://github.com/JLRoper/agent-worktree-gui/commit/86bea388ed56b88aaec57b74624b98af66ea7d97))
- docs(reports): the Initiatives tab as a visual system, round B ([`d251056`](https://github.com/JLRoper/agent-worktree-gui/commit/d251056bddaf1db95875511d0ce7599635a8a2ad))

### Other

- chore: 1.157.2 - the version this landing carries ([`8969cb4`](https://github.com/JLRoper/agent-worktree-gui/commit/8969cb4b6a2a06d57a80abcc2c8f6449da2d259f))

## v1.157.1 — 2026-11-22 · 3 commits

[`9e91629`](https://github.com/JLRoper/agent-worktree-gui/commit/9e916296c55ee5d5129ef9aa7f21c2481138fcd2) · [compare v1.157.0...v1.157.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.157.0...v1.157.1)

### Fixed

- fix(console): the assistant command card draws at the console's one size ([`1d8a8f3`](https://github.com/JLRoper/agent-worktree-gui/commit/1d8a8f3256e95c9e304f4a56ad9a9c60bad0706b))

### Docs & tests

- docs: render the changelog - 683 releases ([`526313b`](https://github.com/JLRoper/agent-worktree-gui/commit/526313b4e9b13f8bfea5ca9c42ddd521374c0099))

### Other

- chore: 1.157.1 - the version this landing carries ([`9e91629`](https://github.com/JLRoper/agent-worktree-gui/commit/9e916296c55ee5d5129ef9aa7f21c2481138fcd2))

## v1.157.0 — 2026-11-22 · 3 commits

[`72ffab4`](https://github.com/JLRoper/agent-worktree-gui/commit/72ffab49a2e855e60c18ceac38c92c82f1cf039a) · [compare v1.156.0...v1.157.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.156.0...v1.157.0)

### Added

- feat(collisions): a version-only overlap is a land order, not a file fight ([`60213e1`](https://github.com/JLRoper/agent-worktree-gui/commit/60213e19cb2cc579ec72c286709fd062e3d4af1e))

### Docs & tests

- docs: render the changelog - 682 releases ([`080226c`](https://github.com/JLRoper/agent-worktree-gui/commit/080226c7cc7eed510240a57d6e34df4ff239609e))

### Other

- chore: 1.157.0 - the version this landing carries ([`72ffab4`](https://github.com/JLRoper/agent-worktree-gui/commit/72ffab49a2e855e60c18ceac38c92c82f1cf039a))

## v1.156.0 — 2026-11-22 · 3 commits

[`760ad9d`](https://github.com/JLRoper/agent-worktree-gui/commit/760ad9dd56ba309b00a315ef668b9fd5f73d4e09) · [compare v1.155.6...v1.156.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.6...v1.156.0)

### Added

- feat(settings): the row kinds and the project chips, explained where they are read ([`67ba305`](https://github.com/JLRoper/agent-worktree-gui/commit/67ba30563c232eabdff4eb55e5e1541813abeb79))

### Docs & tests

- docs: render the changelog - 681 releases ([`e8cdde7`](https://github.com/JLRoper/agent-worktree-gui/commit/e8cdde793bd74ef120691f02edf0a81632c90f7b))

### Other

- chore: 1.156.0 - the version this landing carries ([`760ad9d`](https://github.com/JLRoper/agent-worktree-gui/commit/760ad9dd56ba309b00a315ef668b9fd5f73d4e09))

## v1.155.6 — 2026-11-22 · 3 commits

[`c7f155f`](https://github.com/JLRoper/agent-worktree-gui/commit/c7f155f7aa546a7a9bff22cfa26326d50cfcab35) · [compare v1.155.5...v1.155.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.5...v1.155.6)

### Docs & tests

- docs: render the changelog - 680 releases ([`9d083c9`](https://github.com/JLRoper/agent-worktree-gui/commit/9d083c949545b630a423f17cd7a27a4199ee4c22))

### Other

- a TO line is a console card too, with its thread on the head and its message never clamped ([`8d65048`](https://github.com/JLRoper/agent-worktree-gui/commit/8d650482ac4966684be6e8ea4242ace90ecf35e9))
- chore: 1.155.6 - the version this landing carries ([`c7f155f`](https://github.com/JLRoper/agent-worktree-gui/commit/c7f155f7aa546a7a9bff22cfa26326d50cfcab35))

## v1.155.5 — 2026-11-22 · 4 commits

[`d7d6c6a`](https://github.com/JLRoper/agent-worktree-gui/commit/d7d6c6a1d184594ff49991a3e6f057e61561f1f5) · [compare v1.155.3...v1.155.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.3...v1.155.5)

### Docs & tests

- docs: the landing note carries the run it measured ([`2c32067`](https://github.com/JLRoper/agent-worktree-gui/commit/2c320671812c3275c62daa8edfff511f52cd6343))
- docs: render the changelog - 679 releases ([`a593743`](https://github.com/JLRoper/agent-worktree-gui/commit/a59374372d7db8b059acb73ed38ac428adbddc7c))
- docs: research round B for the Initiatives tab, as a visual system ([`51491d1`](https://github.com/JLRoper/agent-worktree-gui/commit/51491d1bddcc0bab60fdfe48242f28ed9463e3bb))

### Other

- chore: 1.155.5 - the version this landing carries ([`d7d6c6a`](https://github.com/JLRoper/agent-worktree-gui/commit/d7d6c6a1d184594ff49991a3e6f057e61561f1f5))

## v1.155.3 — 2026-11-22 · 4 commits

[`f56da08`](https://github.com/JLRoper/agent-worktree-gui/commit/f56da0843a1d6d69f5bc0a88d3839581e8235788) · [compare v1.155.2...v1.155.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.2...v1.155.3)

### Fixed

- fix(collisions): one live pair is one record, and a gone pair leaves the count ([`f56da08`](https://github.com/JLRoper/agent-worktree-gui/commit/f56da0843a1d6d69f5bc0a88d3839581e8235788))

### Docs & tests

- docs: keep the run's scratch paths out of the research report ([`8bc065e`](https://github.com/JLRoper/agent-worktree-gui/commit/8bc065e5b3bda2070951eb58883835c59b59f0f9))
- docs: render the changelog - 678 releases ([`f76c9be`](https://github.com/JLRoper/agent-worktree-gui/commit/f76c9be8e78444323a49f87d17348a117f2c2cef))

### Other

- the stale test expectations follow the code they were written for ([`17c7806`](https://github.com/JLRoper/agent-worktree-gui/commit/17c78060e2d0cbaedcfa274e2a77da265df19e2c))

## v1.155.2 — 2026-11-22 · 5 commits

[`5ba82d4`](https://github.com/JLRoper/agent-worktree-gui/commit/5ba82d48ee6db63afca3c4060651c65664d0517a) · [compare v1.155.1...v1.155.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.1...v1.155.2)

### Docs & tests

- docs: render the changelog - 677 releases ([`ac327fa`](https://github.com/JLRoper/agent-worktree-gui/commit/ac327faf1ab04e2779265b3644470f152c472c84))
- docs: research round A for the Initiatives tab redesign ([`a557740`](https://github.com/JLRoper/agent-worktree-gui/commit/a5577408b5020b26258ccfc50c8e41085ba21d86))

### Other

- a settled turn clears its cached usage row, so the readout is fresh without maxAge 0 ([`f3f0855`](https://github.com/JLRoper/agent-worktree-gui/commit/f3f085501a572c4a86de4d04180547b56793fff5))
- the compaction count is cached for a minute, not re-scanned on every row refresh ([`7fc0ce4`](https://github.com/JLRoper/agent-worktree-gui/commit/7fc0ce4dcfe548bc39ac51d3aa7b0f0d5f59d3c3))
- chore: 1.155.2 - the version this landing carries ([`5ba82d4`](https://github.com/JLRoper/agent-worktree-gui/commit/5ba82d48ee6db63afca3c4060651c65664d0517a))

## v1.155.1 — 2026-11-22 · 8 commits

[`f26f1a0`](https://github.com/JLRoper/agent-worktree-gui/commit/f26f1a0d4ad32ead50d5dbb79d2bb41aedfe0ff0) · [compare v1.155.0...v1.155.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.155.0...v1.155.1)

### Fixed

- fix(collisions): re-open the card the gate's own shot closed ([`f26f1a0`](https://github.com/JLRoper/agent-worktree-gui/commit/f26f1a0d4ad32ead50d5dbb79d2bb41aedfe0ff0))

### Docs & tests

- docs: render the changelog - 676 releases ([`c1b238b`](https://github.com/JLRoper/agent-worktree-gui/commit/c1b238bd125eb2bcca05b4c2ceefe6561bc9a660))
- test(activity-worker): the fixture cwd is relative, so the push gate passes ([`31b0d8b`](https://github.com/JLRoper/agent-worktree-gui/commit/31b0d8b6d6541f59877a4f01d5e74f702c43737e))

### Other

- a held reply whose thread is gone parks; a stall is labelled by the CPU it burned ([`5d07fe4`](https://github.com/JLRoper/agent-worktree-gui/commit/5d07fe463ee3f60584ac72287921e6b76c5562c1))
- a parent is cached by the branch tip, so an unmoved branch is not re-derived ([`088469e`](https://github.com/JLRoper/agent-worktree-gui/commit/088469e3ca5a71946371dd45f52935f20db28b88))
- an unchanged row costs one git process: the scan caches the date by sha and the count by ref+sha ([`a8961f5`](https://github.com/JLRoper/agent-worktree-gui/commit/a8961f57e1a5ef4bce9b17a3c22d160be9d05355))
- the session readout keeps one read-only store handle, and the index cache knows its store ([`38249b0`](https://github.com/JLRoper/agent-worktree-gui/commit/38249b01a99239cac363a18789ffcc9b85f342a8))
- one activity worker per read kind, so a liveness tick is a message and not a process ([`1d202ff`](https://github.com/JLRoper/agent-worktree-gui/commit/1d202ffc037505b3c562db7b31a2250c42ec1888))

## v1.155.0 — 2026-11-21 · 4 commits

[`993011a`](https://github.com/JLRoper/agent-worktree-gui/commit/993011af570cc3a610c91f01673a8715e8a8e20b) · [compare v1.154.0...v1.155.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.154.0...v1.155.0)

### Docs & tests

- docs: render the changelog - 675 releases ([`afe58ea`](https://github.com/JLRoper/agent-worktree-gui/commit/afe58ea7f0d281e3b5d0748f1d65ad18dd15d6d9))
- docs: the landing note for the auto switch, with what the sweep answered ([`19f6827`](https://github.com/JLRoper/agent-worktree-gui/commit/19f6827deecb3c5171ff55f79b8d03c93c431f60))

### Other

- the auto switch opens the next wave on a read, and defaults off ([`d3fcf09`](https://github.com/JLRoper/agent-worktree-gui/commit/d3fcf0953c5a4054720dcd899214fa9f4987721d))
- chore: 1.155.0 - the version this landing carries ([`993011a`](https://github.com/JLRoper/agent-worktree-gui/commit/993011af570cc3a610c91f01673a8715e8a8e20b))

## v1.154.0 — 2026-11-21 · 5 commits

[`cdb330c`](https://github.com/JLRoper/agent-worktree-gui/commit/cdb330c4194b3e1f9e2c85f24e732e014e70a9cc) · [compare v1.153.2...v1.154.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.153.2...v1.154.0)

### Fixed

- fix: answer the spawn pre-flight from the registry's projects getter ([`365899c`](https://github.com/JLRoper/agent-worktree-gui/commit/365899ce8127b4343193b9ee92f0932458e334ab))

### Docs & tests

- docs: render the changelog - 674 releases ([`5dbe556`](https://github.com/JLRoper/agent-worktree-gui/commit/5dbe5569248e06293749f5f603d5c88661a4e3b6))
- docs: the landing note for a wave's lanes, with what the sweep answered ([`1588b62`](https://github.com/JLRoper/agent-worktree-gui/commit/1588b6266bf97f95892599a809b94eed1377062f))

### Other

- a wave's lanes are derived from its members, and its close is one join ([`88ecc74`](https://github.com/JLRoper/agent-worktree-gui/commit/88ecc74ebc8f3bc07c417b7db96c4078d53fb201))
- chore: 1.154.0 - the version this landing carries ([`cdb330c`](https://github.com/JLRoper/agent-worktree-gui/commit/cdb330c4194b3e1f9e2c85f24e732e014e70a9cc))

## v1.153.2 — 2026-11-21 · 2 commits

[`cc01e29`](https://github.com/JLRoper/agent-worktree-gui/commit/cc01e293be2f915fc8ea3dd7652fcb049e14fac8) · [compare v1.153.1...v1.153.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.153.1...v1.153.2)

### Docs & tests

- docs: render the changelog - 673 releases ([`96c32d8`](https://github.com/JLRoper/agent-worktree-gui/commit/96c32d82b284d3c46b9729d0423c791be95552a3))

### Other

- One Enter in a reply box queued the reply twice (#833) ([`cc01e29`](https://github.com/JLRoper/agent-worktree-gui/commit/cc01e293be2f915fc8ea3dd7652fcb049e14fac8))

## v1.153.1 — 2026-11-21 · 4 commits

[`deed688`](https://github.com/JLRoper/agent-worktree-gui/commit/deed688e90608a64ccff01dda35c3f9178e87840) · [compare v1.153.0...v1.153.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.153.0...v1.153.1)

### Fixed

- fix: the clarify card counts down the window the gateway enforces ([`d435321`](https://github.com/JLRoper/agent-worktree-gui/commit/d4353212c697f8d45ead0f8beed415e1f0fbd072))
- fix: an answer to a closed wait is acknowledged in the room, not dropped ([`0cb23f6`](https://github.com/JLRoper/agent-worktree-gui/commit/0cb23f64981b6579f758c6c4fd868fc4851603aa))

### Docs & tests

- docs: render the changelog - 672 releases ([`f2dcdb8`](https://github.com/JLRoper/agent-worktree-gui/commit/f2dcdb8106af1d798c0376fdbffce01b0930f475))

### Other

- chore: 1.153.1 - the version this landing carries ([`deed688`](https://github.com/JLRoper/agent-worktree-gui/commit/deed688e90608a64ccff01dda35c3f9178e87840))

## v1.153.0 — 2026-11-21 · 5 commits

[`bccae4d`](https://github.com/JLRoper/agent-worktree-gui/commit/bccae4d437b8aa21acb6ee8abccd594f69a5f99c) · [compare v1.152.0...v1.153.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.152.0...v1.153.0)

### Docs & tests

- docs: render the changelog - 671 releases ([`881b12c`](https://github.com/JLRoper/agent-worktree-gui/commit/881b12c0ac9182c7a6148381e79708e7186e473a))
- docs: the landing note for 1.153.0, and the version it carries ([`bccae4d`](https://github.com/JLRoper/agent-worktree-gui/commit/bccae4d437b8aa21acb6ee8abccd594f69a5f99c))

### Other

- the note carries the number the branch actually lands, 1.152.0, and the rebase that moved it ([`f34cce0`](https://github.com/JLRoper/agent-worktree-gui/commit/f34cce05456bd41b938430f68ad49bddb4587e5e))
- the note and the PR say what the full sweep answered, not that it ran ([`8f9cda9`](https://github.com/JLRoper/agent-worktree-gui/commit/8f9cda9e86862ac9657b67b146b38f4bdc5b2925))
- a wave gate reads evidence: the PR through the API, the landing by content, an abandonment by its reason ([`1676ba4`](https://github.com/JLRoper/agent-worktree-gui/commit/1676ba49d6dfc6151881e17a5410484055c828d3))

## v1.152.0 — 2026-11-21 · 8 commits

[`983e373`](https://github.com/JLRoper/agent-worktree-gui/commit/983e373c2eb78398d94edaed70b6800d2a94c206) · [compare v1.151.0...v1.152.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.151.0...v1.152.0)

### Docs & tests

- docs: render the changelog - 670 releases ([`6ff3187`](https://github.com/JLRoper/agent-worktree-gui/commit/6ff31874bc0c14c05cf332c8344da2cda7c93f9e))
- docs: the landing note states the slice, its four acceptance lines and what proves each ([`93a3738`](https://github.com/JLRoper/agent-worktree-gui/commit/93a3738ac550eb1f6fbd60c3a54a8efd467c20a6))
- docs: the landing note names PR 829, the rebased base and the harness catch ([`66b505c`](https://github.com/JLRoper/agent-worktree-gui/commit/66b505c7e48dfcdfd0f8d2233c79591b3e81334b))

### Other

- a wave of tasks has no record and no state a reader can see, so the tab cannot draw one ([`4b35d8f`](https://github.com/JLRoper/agent-worktree-gui/commit/4b35d8f6df38467c75df5bf7119a608f439deaaa))
- the wave lane's live gate is a rumour without a script, so verify:waves-lane runs it ([`54ab3d5`](https://github.com/JLRoper/agent-worktree-gui/commit/54ab3d59c155dabcf1a923171d1bcc1262c21813))
- an initiative with no waves grew a lane of nothing that pushed its card past the pane ([`9093c68`](https://github.com/JLRoper/agent-worktree-gui/commit/9093c6886728b02d685bd28d96f9010db4477e2c))
- the landing note shows the lane at both widths, so the two captures ride with it ([`7eaa712`](https://github.com/JLRoper/agent-worktree-gui/commit/7eaa712ffe7570f438e094ae18d1b57eb7d48764))
- chore: 1.152.0 - the version this landing carries ([`983e373`](https://github.com/JLRoper/agent-worktree-gui/commit/983e373c2eb78398d94edaed70b6800d2a94c206))

## v1.151.0 — 2026-11-21 · 2 commits

[`852cac4`](https://github.com/JLRoper/agent-worktree-gui/commit/852cac454d84d2d5f78f6f63fdadeed2814a39d7) · [compare v1.150.1...v1.151.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.150.1...v1.151.0)

### Docs & tests

- docs: render the changelog - 669 releases ([`3a32f5d`](https://github.com/JLRoper/agent-worktree-gui/commit/3a32f5db7b5d224bac58883814fef77f16fec400))

### Other

- the verdict cell is the badge alone, and the kind gets its own column (#828) ([`852cac4`](https://github.com/JLRoper/agent-worktree-gui/commit/852cac454d84d2d5f78f6f63fdadeed2814a39d7))

## v1.150.1 — 2026-11-21 · 4 commits

[`2b7a0d9`](https://github.com/JLRoper/agent-worktree-gui/commit/2b7a0d9be75baab62c00a21aec2f3d209fb33105) · [compare v1.150.0...v1.150.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.150.0...v1.150.1)

### Fixed

- fix: a turn parked on a clarify or an approval is not a stall ([`2b7a0d9`](https://github.com/JLRoper/agent-worktree-gui/commit/2b7a0d9be75baab62c00a21aec2f3d209fb33105))

### Docs & tests

- docs: the landing note and the report carry 1.150.0 and the rebased line numbers ([`61ba276`](https://github.com/JLRoper/agent-worktree-gui/commit/61ba27688d9e906691d556b75ec1883f97dc1fc9))
- docs: the sweep paragraph names both runs and what each answered ([`c19e9e1`](https://github.com/JLRoper/agent-worktree-gui/commit/c19e9e193e9c402182e08f3a33247a6eed5bf8b9))
- docs: render the changelog - 668 releases ([`e27192a`](https://github.com/JLRoper/agent-worktree-gui/commit/e27192a6b274b545c00f56609a854d40dd3b2177))

## v1.150.0 — 2026-11-21 · 6 commits

[`acd3d7c`](https://github.com/JLRoper/agent-worktree-gui/commit/acd3d7c490e86618a16f736ec3f022c1e67f9338) · [compare v1.149.0...v1.150.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.149.0...v1.150.0)

### Docs & tests

- docs: the 1.149.0 landing note records the pre-flight, the digest block and the refusals' remedies ([`7ae7769`](https://github.com/JLRoper/agent-worktree-gui/commit/7ae7769d12b5f9a4607a6cf831e02567b2fe2d4d))
- docs: the landing note records the catch-up onto 1.148.1 and the tip's re-measured numbers ([`69acee7`](https://github.com/JLRoper/agent-worktree-gui/commit/69acee7bac305ffdf06907415368975d69507964))
- docs: render the changelog - 667 releases ([`e8341c6`](https://github.com/JLRoper/agent-worktree-gui/commit/e8341c636ab6e3367e861de3b0835400ad20a422))
- docs: the 1.149.0 landing note and the pre-lift evidence page ([`e470931`](https://github.com/JLRoper/agent-worktree-gui/commit/e470931929dc6517594bccea146221b1534ecbe1))

### Other

- a SPAWN carrying a queue row cuts a tree that is already lifted ([`b76da2c`](https://github.com/JLRoper/agent-worktree-gui/commit/b76da2cbb64985f630c3bb1404f9c6e4b9716ab1))
- chore: 1.150.0 - the version this landing carries ([`acd3d7c`](https://github.com/JLRoper/agent-worktree-gui/commit/acd3d7c490e86618a16f736ec3f022c1e67f9338))

## v1.149.0 — 2026-11-21 · 4 commits

[`9a3b57e`](https://github.com/JLRoper/agent-worktree-gui/commit/9a3b57ece690b3f322016f122529d4a6727adad8) · [compare v1.148.1...v1.149.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.148.1...v1.149.0)

### Docs & tests

- docs: the layers table names the task row's PR and detail ([`1f9708f`](https://github.com/JLRoper/agent-worktree-gui/commit/1f9708f84a1344a728d627c9046190dd44a815b5))
- docs: the capture note says what was measured, not more ([`345f304`](https://github.com/JLRoper/agent-worktree-gui/commit/345f304dcaf279763595d27a42ba8a80869ba03b))
- docs: render the changelog - 666 releases ([`99b7466`](https://github.com/JLRoper/agent-worktree-gui/commit/99b7466b9ac9795044076abfeef17cb73bb9042f))

### Other

- a SPAWN is checked before its line, and every refusal names the fix ([`9a3b57e`](https://github.com/JLRoper/agent-worktree-gui/commit/9a3b57ece690b3f322016f122529d4a6727adad8))

## v1.148.1 — 2026-11-21 · 5 commits

[`9a4b9a7`](https://github.com/JLRoper/agent-worktree-gui/commit/9a4b9a733d582736ea83de61e4fdb4cf3a3a7746) · [compare v1.148.0...v1.148.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.148.0...v1.148.1)

### Docs & tests

- docs: render the changelog - 665 releases ([`e2bebda`](https://github.com/JLRoper/agent-worktree-gui/commit/e2bebdab71fa51ca9ec175fcd30cb40291edf3e8))
- docs: the 1.148.0 landing note records the landing - PR 823, its squash commit and the tip ([`0551b8e`](https://github.com/JLRoper/agent-worktree-gui/commit/0551b8e99604fa11f906aa3975ceb17d26cad6d1))
- docs: the landing note names the render, not a tip that its own commit moves ([`1aad736`](https://github.com/JLRoper/agent-worktree-gui/commit/1aad736b742fbff155a8fb9240dedeab94df7273))
- docs: the waves-of-work design note, grounded in the records and the gates ([`2362ea3`](https://github.com/JLRoper/agent-worktree-gui/commit/2362ea3ea6b4c1fddc01b10bd12b09da701019c0))

### Other

- chore: 1.148.1 - the version this landing carries ([`9a4b9a7`](https://github.com/JLRoper/agent-worktree-gui/commit/9a4b9a733d582736ea83de61e4fdb4cf3a3a7746))

## v1.148.0 — 2026-11-21 · 2 commits

[`d839fe3`](https://github.com/JLRoper/agent-worktree-gui/commit/d839fe3fe855448e722f6901bb1c6e50cd9019c5) · [compare v1.147.0...v1.148.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.147.0...v1.148.0)

### Docs & tests

- docs: render the changelog - 664 releases ([`fb5dea9`](https://github.com/JLRoper/agent-worktree-gui/commit/fb5dea9f7709891347d9429b730e22355d07a14f))

### Other

- the auto-allowed review card is one summary line, with its record behind Details (#823) ([`d839fe3`](https://github.com/JLRoper/agent-worktree-gui/commit/d839fe3fe855448e722f6901bb1c6e50cd9019c5))

## v1.147.0 — 2026-11-21 · 2 commits

[`b642899`](https://github.com/JLRoper/agent-worktree-gui/commit/b6428999437551d973f070265cf97370e48f3b81) · [compare v1.146.0...v1.147.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.146.0...v1.147.0)

### Docs & tests

- docs: render the changelog - 663 releases ([`5692964`](https://github.com/JLRoper/agent-worktree-gui/commit/56929642f5c26ca1a19e7ac8c6827599f14a3d8e))

### Other

- the collision card is a summary over four closed sections ([`b642899`](https://github.com/JLRoper/agent-worktree-gui/commit/b6428999437551d973f070265cf97370e48f3b81))

## v1.146.0 — 2026-11-21 · 2 commits

[`fb46b15`](https://github.com/JLRoper/agent-worktree-gui/commit/fb46b15659d450c33ae229daf567829dee2423d1) · [compare v1.145.1...v1.146.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.145.1...v1.146.0)

### Docs & tests

- docs: render the changelog - 662 releases ([`7946eec`](https://github.com/JLRoper/agent-worktree-gui/commit/7946eeccd6cda8325835ce37639859894b48420a))

### Other

- the kind a cut recorded is on the row, and its lift has a control ([`fb46b15`](https://github.com/JLRoper/agent-worktree-gui/commit/fb46b15659d450c33ae229daf567829dee2423d1))

## v1.145.1 — 2026-11-21 · 3 commits

[`46f9f63`](https://github.com/JLRoper/agent-worktree-gui/commit/46f9f631c16eb32fccff29006eb61472ad31bff1) · [compare v1.145.0...v1.145.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.145.0...v1.145.1)

### Fixed

- fix: the own-tree guard asks whether the cwd is inside the tree (#820) ([`46f9f63`](https://github.com/JLRoper/agent-worktree-gui/commit/46f9f631c16eb32fccff29006eb61472ad31bff1))

### Docs & tests

- test: give the turnover-mark harness the two name-line chips it was missing ([`1728527`](https://github.com/JLRoper/agent-worktree-gui/commit/17285275b461407b4cd10b88f2b2a3b22837bb47))
- docs: render the changelog - 661 releases ([`7bf705a`](https://github.com/JLRoper/agent-worktree-gui/commit/7bf705a4ae98cd42c3e8681371a6f4bddf20234d))

## v1.145.0 — 2026-11-21 · 7 commits

[`f04a525`](https://github.com/JLRoper/agent-worktree-gui/commit/f04a525965ef3e1a16d54c4f650e8e781b7a6406) · [compare v1.144.0...v1.145.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.144.0...v1.145.0)

### Docs & tests

- docs: render the changelog - 660 releases ([`a5f2646`](https://github.com/JLRoper/agent-worktree-gui/commit/a5f26461a3563df41ab54cfa1921c9091e8d34f8))

### Other

- Seed the missing worktree under the fixture's own home ([`4ee6e5c`](https://github.com/JLRoper/agent-worktree-gui/commit/4ee6e5c2549fcc031ffe40cbaea33301121f7cff))
- Record the gate ledger from the final run ([`68652ec`](https://github.com/JLRoper/agent-worktree-gui/commit/68652ec2d502b9b09b9eeab20666ddb1eb3377e1))
- Record 1.144.0 in the report header ([`b96d462`](https://github.com/JLRoper/agent-worktree-gui/commit/b96d462638c22eec0c96e767c70ba73b3a9c135a))
- Point the baseline at its capture set, not a scratch ledger ([`417a189`](https://github.com/JLRoper/agent-worktree-gui/commit/417a1897e4c2fa0e1aeba112e4c619ec95c6d7a1))
- row-chips: one collision diamond per row, and no counts chip ([`2e6889d`](https://github.com/JLRoper/agent-worktree-gui/commit/2e6889d29dc1cb69c36d1e65fc5a4a11e0c663ad))
- chore: 1.145.0 - the version this landing carries ([`f04a525`](https://github.com/JLRoper/agent-worktree-gui/commit/f04a525965ef3e1a16d54c4f650e8e781b7a6406))

## v1.144.0 — 2026-11-21 · 3 commits

[`5b351ee`](https://github.com/JLRoper/agent-worktree-gui/commit/5b351eee51ac93ae2f5a1b271a4b48fbc886e5d1) · [compare v1.143.0...v1.144.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.143.0...v1.144.0)

### Docs & tests

- docs: render the changelog - 659 releases ([`c2bd55f`](https://github.com/JLRoper/agent-worktree-gui/commit/c2bd55f03e5a36401ac9a01a6d583e3519202e6f))

### Other

- Redesign the Initiatives tab, measured before and after ([`8c65066`](https://github.com/JLRoper/agent-worktree-gui/commit/8c65066b5f8c3147cdd5f358b2a9567f73258205))
- chore: 1.144.0 - the version this landing carries ([`5b351ee`](https://github.com/JLRoper/agent-worktree-gui/commit/5b351eee51ac93ae2f5a1b271a4b48fbc886e5d1))

## v1.143.0 — 2026-11-21 · 2 commits

[`d069636`](https://github.com/JLRoper/agent-worktree-gui/commit/d069636ee194be66bd5063b5d31758d24e8de38d) · [compare v1.142.2...v1.143.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.142.2...v1.143.0)

### Docs & tests

- docs: render the changelog - 658 releases ([`158d0f6`](https://github.com/JLRoper/agent-worktree-gui/commit/158d0f69066158d7cf44dc8ccc40102f4132106c))

### Other

- Record a collision whose counterpart answers to nothing as resolved by absence (#817) ([`d069636`](https://github.com/JLRoper/agent-worktree-gui/commit/d069636ee194be66bd5063b5d31758d24e8de38d))

## v1.142.2 — 2026-11-20 · 1 commit

[`f66432c`](https://github.com/JLRoper/agent-worktree-gui/commit/f66432cc1357abe125e3d7f196b87f31eedbf246) · [compare v1.142.1...v1.142.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.142.1...v1.142.2)

### Other

- Resolve a collision card's counterpart, and retire a report its landing has passed (#816) ([`f66432c`](https://github.com/JLRoper/agent-worktree-gui/commit/f66432cc1357abe125e3d7f196b87f31eedbf246))

## v1.142.1 — 2026-11-20 · 1 commit

[`4fd508d`](https://github.com/JLRoper/agent-worktree-gui/commit/4fd508df6ce75e89f7245403774b5873a3dbd3dd) · [compare v1.142.0...v1.142.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.142.0...v1.142.1)

### Docs & tests

- docs: the landing note records the landing, with PR 814 and the merge sha ([`4fd508d`](https://github.com/JLRoper/agent-worktree-gui/commit/4fd508df6ce75e89f7245403774b5873a3dbd3dd))

## v1.142.0 — 2026-11-20 · 3 commits

[`0f7703a`](https://github.com/JLRoper/agent-worktree-gui/commit/0f7703a7b8fb7de45b8bbd2cfe8b4d1070bde19a) · [compare v1.141.0...v1.142.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.141.0...v1.142.0)

### Docs & tests

- docs: render the changelog - 655 releases ([`a33e7b9`](https://github.com/JLRoper/agent-worktree-gui/commit/a33e7b9617654b27fab167ff20b55c0a85847055))
- docs: the row chips landing note - what the reader sees, and the gate that proved it ([`a0b63d5`](https://github.com/JLRoper/agent-worktree-gui/commit/a0b63d5039c0db1fc62384c98c0e1f7414a7280c))

### Other

- the row's result review chip gets a column of its own, so the name is not squeezed ([`0f7703a`](https://github.com/JLRoper/agent-worktree-gui/commit/0f7703a7b8fb7de45b8bbd2cfe8b4d1070bde19a))

## v1.141.0 — 2026-11-20 · 9 commits

[`00541e4`](https://github.com/JLRoper/agent-worktree-gui/commit/00541e4b5131b64c3e69eb0fa4e2055ad351da1b) · [compare v1.140.0...v1.141.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.140.0...v1.141.0)

### Fixed

- fix(test): the Initiatives fixture names its tree without a drive letter ([`871346f`](https://github.com/JLRoper/agent-worktree-gui/commit/871346f0916b6ab38698ae6e900f076d8a59b752))

### Docs & tests

- docs: render the changelog - 654 releases ([`2068c7a`](https://github.com/JLRoper/agent-worktree-gui/commit/2068c7a36f4fb5870c27f66d60a1c30817c381fa))
- docs: the landing note for 1.140.0 - the Initiatives tab draws the queue's own card ([`84513a1`](https://github.com/JLRoper/agent-worktree-gui/commit/84513a1172111d4c588148372cb55766b8da9168))
- docs: the 1.140.0 note states the width it measured, and the three readings it did not take ([`36b3d01`](https://github.com/JLRoper/agent-worktree-gui/commit/36b3d01af64ac9e6c3f124ec930ce1e628118d1f))

### Other

- Minimise the result and collision cards to one-line chips ([`8805dc8`](https://github.com/JLRoper/agent-worktree-gui/commit/8805dc88243b7487bcf288801c009f585dfe46a5))
- Hold the caret when a chip's card is redrawn, and repaint its marks on every press ([`943f74c`](https://github.com/JLRoper/agent-worktree-gui/commit/943f74c386b01f91fe0dcf828c3dd7e5cd2dbcd6))
- Drive the chip gate from the panel's own snapshot, and prove the muted chip ([`3508701`](https://github.com/JLRoper/agent-worktree-gui/commit/350870170da6b8aa69062bd585765f3d5ab71b54))
- Spell the drive letter from parts, so the tree's own path gate is clean ([`eda1e80`](https://github.com/JLRoper/agent-worktree-gui/commit/eda1e80458402b3bc7584b0052e2b1e180dcaac7))
- chore: 1.141.0 - the version this landing carries ([`00541e4`](https://github.com/JLRoper/agent-worktree-gui/commit/00541e4b5131b64c3e69eb0fa4e2055ad351da1b))

## v1.140.0 — 2026-11-20 · 6 commits

[`a39d4e1`](https://github.com/JLRoper/agent-worktree-gui/commit/a39d4e1bd810c23fd057aa3b7d20379d1c2b3eb1) · [compare v1.139.0...v1.140.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.139.0...v1.140.0)

### Added

- feat(initiatives): draw the assistant's tasks with the queue's own card ([`9c23235`](https://github.com/JLRoper/agent-worktree-gui/commit/9c2323594a2d72daa04c7d5dbb884c818f69e532))

### Fixed

- fix(initiatives): keep the card's node, and prove the card in the gate ([`131daa8`](https://github.com/JLRoper/agent-worktree-gui/commit/131daa89835fd723520e825f145f276ac4c1c363))

### Docs & tests

- docs(header): the Active switch's storage key is new, and the comment says so ([`bc7f73d`](https://github.com/JLRoper/agent-worktree-gui/commit/bc7f73dc08e476c3ef632b85bbf87f91540dd2a6))
- docs: render the changelog - 653 releases ([`d6e2874`](https://github.com/JLRoper/agent-worktree-gui/commit/d6e28743cf20c19c8061c20e01003045721cf973))
- docs: the landing note for 1.139.0 - the Active bolt is a General row that ships off ([`e779bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/e779bb139f86cf4c0b1efacd1cc6a312dbf5c1bc))

### Other

- chore: 1.140.0 - the version this landing carries ([`a39d4e1`](https://github.com/JLRoper/agent-worktree-gui/commit/a39d4e1bd810c23fd057aa3b7d20379d1c2b3eb1))

## v1.139.0 — 2026-11-20 · 4 commits

[`045a18d`](https://github.com/JLRoper/agent-worktree-gui/commit/045a18d96b3d4680ef42172fbaae6c2dc9401b69) · [compare v1.138.1...v1.139.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.138.1...v1.139.0)

### Added

- feat(header): the Hot bolt reads Active, behind a General settings row that ships off ([`1bb9da1`](https://github.com/JLRoper/agent-worktree-gui/commit/1bb9da1d6e46f4a2935a75e1042d923fd6f9ea48))

### Docs & tests

- docs: render the changelog - 652 releases ([`21be1ba`](https://github.com/JLRoper/agent-worktree-gui/commit/21be1ba0b6267d7ef0641f74c2cb747c0163cb09))
- test(header): the hot-mark gate turns the new row on, and measures the gap to the pen beside it ([`948aebe`](https://github.com/JLRoper/agent-worktree-gui/commit/948aebea1fddb91cba1d9ee256c2c78ce6ce971b))

### Other

- chore: 1.139.0 - the version this landing carries ([`045a18d`](https://github.com/JLRoper/agent-worktree-gui/commit/045a18d96b3d4680ef42172fbaae6c2dc9401b69))

## v1.138.1 — 2026-11-20 · 8 commits

[`ab4951c`](https://github.com/JLRoper/agent-worktree-gui/commit/ab4951cf862bb9c44748099b7b5265d6dcd6110c) · [compare v1.138.0...v1.138.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.138.0...v1.138.1)

### Fixed

- fix(assistant): a TO is delivered once, and its thread is claimed before the send ([`6662951`](https://github.com/JLRoper/agent-worktree-gui/commit/666295158b1d9652e208bbe470f239608733ccd3))

### Docs & tests

- docs(clarify): the shots carry 1.138.0 ([`a438493`](https://github.com/JLRoper/agent-worktree-gui/commit/a4384939016f97a4259aa75becf159a824d3c57b))
- docs: render the changelog - 651 releases ([`090cbfe`](https://github.com/JLRoper/agent-worktree-gui/commit/090cbfeec8652795506d01e242d304218f2b8798))
- docs: the landing note for 1.138.0 - one row per clarify question, and a count of what is waiting ([`272ba6c`](https://github.com/JLRoper/agent-worktree-gui/commit/272ba6cf3ac607758a1941b26db4b1d20d425e06))
- docs: the landing note for 1.137.1 - a TO is keyed and its thread is claimed ([`770ab98`](https://github.com/JLRoper/agent-worktree-gui/commit/770ab98f3d823b3ea5b028366579e5f558c36bc2))
- docs: the 1.137.1 note states the ledger's first-boot gap and the full sweep ([`f7fb76e`](https://github.com/JLRoper/agent-worktree-gui/commit/f7fb76eb4f19dc37ad66343b7da190f2d80727fc))
- docs: the landing note is 1.138.1, above the base another lane moved ([`4e441b3`](https://github.com/JLRoper/agent-worktree-gui/commit/4e441b3e4f903ce19c798c2fec41f530786757f6))

### Other

- chore: 1.138.1 - the version this landing carries ([`ab4951c`](https://github.com/JLRoper/agent-worktree-gui/commit/ab4951cf862bb9c44748099b7b5265d6dcd6110c))

## v1.138.0 — 2026-11-20 · 6 commits

[`f74fbf2`](https://github.com/JLRoper/agent-worktree-gui/commit/f74fbf27c1f789d2f10c8361bedaadc6bfde6028) · [compare v1.137.0...v1.138.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.137.0...v1.138.0)

### Added

- feat(clarify): collapse each clarify question to one item, and count only what is waiting ([`7dbd898`](https://github.com/JLRoper/agent-worktree-gui/commit/7dbd89870ae6d8b21a981dc81649a28d3f63260f))

### Docs & tests

- docs: render the changelog - 650 releases ([`8e0c018`](https://github.com/JLRoper/agent-worktree-gui/commit/8e0c0187f757e8a710d7a3e6d70cfd7130e702fd))
- docs: the landing note for 1.137.0 - the drop-all button removes only the rows labelled drop ([`8ad4f1b`](https://github.com/JLRoper/agent-worktree-gui/commit/8ad4f1b2b7d2878e167ed03a3bde0e5279a81f7e))
- docs: the 1.137.0 note carries its own gate screenshots ([`1b9ccca`](https://github.com/JLRoper/agent-worktree-gui/commit/1b9cccacf0dd2567093f92bb35ba7b0b821e855e))
- test(clarify): prove the collapse, the reply and the button count headless at 1440x900 ([`99e64ed`](https://github.com/JLRoper/agent-worktree-gui/commit/99e64edb0a9c7dca489e044323a53e4af3643b15))

### Other

- chore: 1.138.0 - the version this landing carries ([`f74fbf2`](https://github.com/JLRoper/agent-worktree-gui/commit/f74fbf27c1f789d2f10c8361bedaadc6bfde6028))

## v1.137.0 — 2026-11-20 · 5 commits

[`737f5e6`](https://github.com/JLRoper/agent-worktree-gui/commit/737f5e68ebb0cd6f07e4d935c0aa35f7c9d664de) · [compare v1.136.0...v1.137.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.136.0...v1.137.0)

### Added

- feat(cleanup): a drop-all-suggested button that drops only the rows labelled drop ([`74e66dc`](https://github.com/JLRoper/agent-worktree-gui/commit/74e66dc5c1bcc23dc2670e5709aa9e54f6f84ff4))

### Docs & tests

- docs: render the changelog - 649 releases ([`b4cb27e`](https://github.com/JLRoper/agent-worktree-gui/commit/b4cb27e53f9e5c8068e9d2233f343249a51390ea))
- test(cleanup): the drop-all gate at 1440x900, and the chip's harness learns the button beside it ([`2d411a7`](https://github.com/JLRoper/agent-worktree-gui/commit/2d411a7ac4e1b23eabe741f184ae3ef6201730b5))
- test(cleanup): the drop-all fixtures use a drive-free path, so the absolute-path gate stays green ([`05129ca`](https://github.com/JLRoper/agent-worktree-gui/commit/05129caabc8b96e67b0712c15b101ce34cdf761d))

### Other

- chore: 1.137.0 - the version this landing carries ([`737f5e6`](https://github.com/JLRoper/agent-worktree-gui/commit/737f5e68ebb0cd6f07e4d935c0aa35f7c9d664de))

## v1.136.0 — 2026-11-19 · 6 commits

[`462fd1d`](https://github.com/JLRoper/agent-worktree-gui/commit/462fd1dcdaf594f32803f4b26e295fc4f603ddcf) · [compare v1.133.0...v1.136.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.133.0...v1.136.0)

### Fixed

- fix(collisions): two trees on one commit are not an answer git gave ([`7d50b3c`](https://github.com/JLRoper/agent-worktree-gui/commit/7d50b3ce91ab9dc7f46b6a55a6a3e97d4b932cd5))
- fix(collisions): git's answer survives the press on the card ([`2358ed2`](https://github.com/JLRoper/agent-worktree-gui/commit/2358ed2ce121d60b9110e7d04089247460fa8008))
- fix(assistant): the Initiatives pane scrolls inside the float ([`34c966e`](https://github.com/JLRoper/agent-worktree-gui/commit/34c966e664ad115325cc127daad7aa8d0a39f978))

### Docs & tests

- docs: render the changelog - 648 releases ([`603e839`](https://github.com/JLRoper/agent-worktree-gui/commit/603e8391e0be7322af63248ece8e341566079e6a))
- docs: the landing note for 1.136.0 - the panel's panes scroll inside the float ([`ba248d2`](https://github.com/JLRoper/agent-worktree-gui/commit/ba248d299e733753953786ec60056d2acac75c44))

### Other

- chore: 1.136.0 - the version this landing carries ([`462fd1d`](https://github.com/JLRoper/agent-worktree-gui/commit/462fd1dcdaf594f32803f4b26e295fc4f603ddcf))

## v1.133.0 — 2026-11-19 · 6 commits

[`ff54ac1`](https://github.com/JLRoper/agent-worktree-gui/commit/ff54ac1b313e5fa964320662d4f3f67fbf272f6e) · [compare v1.132.0...v1.133.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.132.0...v1.133.0)

### Added

- feat(collisions): settle a pair from git's own merge answer before the reader sees it ([`ccbd75d`](https://github.com/JLRoper/agent-worktree-gui/commit/ccbd75dff9437660b015187839beedf2c4129667))

### Fixed

- fix(chart): the gate's header names the npm root without a machine path ([`dcd7960`](https://github.com/JLRoper/agent-worktree-gui/commit/dcd7960b296a227a755effbb6a3f82b9e7042d67))

### Docs & tests

- docs: render the changelog - 647 releases ([`199b4f1`](https://github.com/JLRoper/agent-worktree-gui/commit/199b4f18f56a674add404b31917c136f9f826d9b))
- docs: render the changelog - 647 releases ([`182a223`](https://github.com/JLRoper/agent-worktree-gui/commit/182a223f37322cb0879c0cb0d99dba2098623238))
- docs: the landing note for 1.132.0 - the reviewed chip is a switch beside the columns ([`91d27bd`](https://github.com/JLRoper/agent-worktree-gui/commit/91d27bd6c89e91f0ffcc7439477fe961a3492a21))

### Other

- chore: 1.133.0 - the version this landing carries ([`ff54ac1`](https://github.com/JLRoper/agent-worktree-gui/commit/ff54ac1b313e5fa964320662d4f3f67fbf272f6e))

## v1.132.0 — 2026-11-19 · 8 commits

[`7b4bcdc`](https://github.com/JLRoper/agent-worktree-gui/commit/7b4bcdc231a21aae6f481c0492e2cb228a2d5baa) · [compare v1.131.0...v1.132.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.131.0...v1.132.0)

### Added

- feat(chart): the reviewed chip is one more switch in the chart's column control ([`de33a82`](https://github.com/JLRoper/agent-worktree-gui/commit/de33a82ac7069ed1238844e07f8e42e8f17c8e89))

### Docs & tests

- docs: render the changelog - 646 releases ([`45ebbc3`](https://github.com/JLRoper/agent-worktree-gui/commit/45ebbc3265cc3ac720f40dd8ec718f3493410c28))
- docs: the landing note for 1.131.0 - the tree list the last scan read, served until the scan replaces it ([`ed9d3ae`](https://github.com/JLRoper/agent-worktree-gui/commit/ed9d3aeb1a77569b26a5b957cc3be280b7361219))
- test(chart): a live gate drives the chip's switch at 1440x900 - open, on, off, and after a reload ([`825f0ca`](https://github.com/JLRoper/agent-worktree-gui/commit/825f0caed5da65a7040506d404eb1738c34375fe))
- docs(board): the reviewed chip is switched in Chart columns, last in the list ([`4db3b66`](https://github.com/JLRoper/agent-worktree-gui/commit/4db3b66d979361d10227459356d98e4d52d5dc43))
- test(chart): the chip gate's shots are taken on the landed build (1.130.0) ([`6e7afea`](https://github.com/JLRoper/agent-worktree-gui/commit/6e7afea102e4d13751c7873402a07ea74f7b1100))
- docs(chart): the switch's own words use plain hyphens, not em dashes ([`1566f53`](https://github.com/JLRoper/agent-worktree-gui/commit/1566f5349cbf68e540ee874b096f35ed0ed27820))

### Other

- chore: 1.132.0 - the version this landing carries ([`7b4bcdc`](https://github.com/JLRoper/agent-worktree-gui/commit/7b4bcdc231a21aae6f481c0492e2cb228a2d5baa))

## v1.131.0 — 2026-11-19 · 11 commits

[`08ab809`](https://github.com/JLRoper/agent-worktree-gui/commit/08ab8093cd6ea3c6cdb6498a1d549b97b36bc732) · [compare v1.129.0...v1.131.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.129.0...v1.131.0)

### Added

- feat: the last successful tree scan is cached, so a boot paints placed rows ([`2715ad0`](https://github.com/JLRoper/agent-worktree-gui/commit/2715ad053c24eba8868dc3a86041b346b58ea0d1))
- feat: the board waits for the scan instead of calling agents unattached ([`7dbb36d`](https://github.com/JLRoper/agent-worktree-gui/commit/7dbb36db731a91c949c3925da279c56417c9efec))

### Fixed

- fix: a fast pass does not claim the tree list was enumerated ([`575ffc6`](https://github.com/JLRoper/agent-worktree-gui/commit/575ffc653a5b3623007a531629dbc3711059dcd9))
- fix: the held order holds the SET as well as the sequence ([`df9f40e`](https://github.com/JLRoper/agent-worktree-gui/commit/df9f40ecf84f95f764feceb917dc5c93ec0f920d))
- fix: the painted order holds through a slow first pass ([`e26150f`](https://github.com/JLRoper/agent-worktree-gui/commit/e26150fa39999ecf2849a801a19d20c563a7b30a))
- fix: the hold is the cached flag, not a deadline ([`488ecfd`](https://github.com/JLRoper/agent-worktree-gui/commit/488ecfdeb4793d9a438bed0b612db61f2274e57f))

### Docs & tests

- docs: render the changelog - 645 releases ([`42990c2`](https://github.com/JLRoper/agent-worktree-gui/commit/42990c205ba9fb179c15a578c746a613df1fd109))
- docs: the landing note for 1.129.0 - each collision side names the task it is working ([`31dfb2d`](https://github.com/JLRoper/agent-worktree-gui/commit/31dfb2d4d0a7e256b44c79107fe51b373205c593))
- test: a stale row survives the pass after the one that marked it ([`44bcead`](https://github.com/JLRoper/agent-worktree-gui/commit/44bceade21755f0f16db7254b0a850d00316f1c8))
- test: the cache tests name no folder on this machine ([`8a0e687`](https://github.com/JLRoper/agent-worktree-gui/commit/8a0e6873df4fdf14f89762ffa92bf02fee627b7e))

### Other

- chore: 1.131.0 - the version this landing carries ([`08ab809`](https://github.com/JLRoper/agent-worktree-gui/commit/08ab8093cd6ea3c6cdb6498a1d549b97b36bc732))

## v1.129.0 — 2026-11-19 · 5 commits

[`763c88e`](https://github.com/JLRoper/agent-worktree-gui/commit/763c88e7f1846b82e38a35ef8466ab842fc40193) · [compare v1.128.0...v1.129.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.128.0...v1.129.0)

### Added

- feat(collisions): each side names the task it is working ([`899eac3`](https://github.com/JLRoper/agent-worktree-gui/commit/899eac3fa17ee714a30679ab762cde2e03a172b8))

### Docs & tests

- docs: render the changelog - 644 releases ([`34a87ef`](https://github.com/JLRoper/agent-worktree-gui/commit/34a87ef5d45542750f18265d5171bf02954cf209))
- docs: the landing note for 1.128.0 - a collision is one card per pair, on both rows ([`efa9ca2`](https://github.com/JLRoper/agent-worktree-gui/commit/efa9ca2996914191d65e2fbffd04e362f9c295e0))
- test(collisions): the pair proof shoots the task line, the no-row side and the done side ([`850dc6a`](https://github.com/JLRoper/agent-worktree-gui/commit/850dc6a7604b8ece2903ee4f6fb64449a914e035))

### Other

- chore: 1.129.0 - the version this landing carries ([`763c88e`](https://github.com/JLRoper/agent-worktree-gui/commit/763c88e7f1846b82e38a35ef8466ab842fc40193))

## v1.128.0 — 2026-11-19 · 6 commits

[`9f5d59c`](https://github.com/JLRoper/agent-worktree-gui/commit/9f5d59ce2613b224479dbcb9cd47476ce9e17afa) · [compare v1.127.0...v1.128.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.127.0...v1.128.0)

### Added

- feat(collisions): one card per pair, drawn on both rows, and siblings compared against each other ([`fd14702`](https://github.com/JLRoper/agent-worktree-gui/commit/fd1470244009e51c67f38f7d835874ae0e0a4b50))

### Docs & tests

- docs: render the changelog - 643 releases ([`e8912b1`](https://github.com/JLRoper/agent-worktree-gui/commit/e8912b163237b89bd42aea92f795c1ea0a1855bc))
- docs: the landing note for 1.127.0 - the clarify history behind the header's fourth control ([`d58d18a`](https://github.com/JLRoper/agent-worktree-gui/commit/d58d18ac6e1fd5e0cc5e3898bb58bbccacaf0976))
- test(collisions): the pair proof shoots the two rows it compares, and the old harness reads the task label ([`ca7b43e`](https://github.com/JLRoper/agent-worktree-gui/commit/ca7b43e21b051ecf7dac46059039d76d045fa968))

### Other

- The header's own order test now names four controls, Clarify between the search and Human ([`f28675b`](https://github.com/JLRoper/agent-worktree-gui/commit/f28675b4ae6a370f9418358790456809b6aeba04))
- chore: 1.128.0 - the version this landing carries ([`9f5d59c`](https://github.com/JLRoper/agent-worktree-gui/commit/9f5d59ce2613b224479dbcb9cd47476ce9e17afa))

## v1.127.0 — 2026-11-19 · 3 commits

[`16ef0f9`](https://github.com/JLRoper/agent-worktree-gui/commit/16ef0f9af13baaf6f95151e59be033a0ef836a0a) · [compare v1.126.0...v1.127.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.126.0...v1.127.0)

### Docs & tests

- docs: render the changelog - 642 releases ([`6d25db7`](https://github.com/JLRoper/agent-worktree-gui/commit/6d25db7cff18ce0536dae68c217a962dcd6ab121))
- docs: the landing note for 1.126.0 - an assistant on an initiative, expanded to its exact tasks ([`cc538d3`](https://github.com/JLRoper/agent-worktree-gui/commit/cc538d39da85fd13221aea3fd19f299b0792f076))

### Other

- The floating header's fourth control: every clarify question, answered and greyed ([`16ef0f9`](https://github.com/JLRoper/agent-worktree-gui/commit/16ef0f9af13baaf6f95151e59be033a0ef836a0a))

## v1.126.0 — 2026-11-19 · 3 commits

[`cb0bc37`](https://github.com/JLRoper/agent-worktree-gui/commit/cb0bc37ab8d3a4c8c9ba3dd8c9a820081f274b35) · [compare v1.125.0...v1.126.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.125.0...v1.126.0)

### Docs & tests

- docs: render the changelog - 640 releases ([`81829f6`](https://github.com/JLRoper/agent-worktree-gui/commit/81829f6cabea7d8af4f13576203b37a36bcc031b))
- docs: the landing note for 1.125.0 - a tier that decides only whether the card is asked ([`7a374c5`](https://github.com/JLRoper/agent-worktree-gui/commit/7a374c597749fafa7c9256372d7123cbe740dd54))

### Other

- Expand an assistant on an initiative to the exact tasks it is doing there ([`cb0bc37`](https://github.com/JLRoper/agent-worktree-gui/commit/cb0bc37ab8d3a4c8c9ba3dd8c9a820081f274b35))

## v1.125.0 — 2026-11-19 · 6 commits

[`2b3a599`](https://github.com/JLRoper/agent-worktree-gui/commit/2b3a5991f87b5d428198c945067210478f5da02d) · [compare v1.124.0...v1.125.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.124.0...v1.125.0)

### Added

- feat: a permission tier in settings, and the actor on every change ([`e41b056`](https://github.com/JLRoper/agent-worktree-gui/commit/e41b056fbe7884a27799de15e3a46e713ebb50e1))
- feat: WORKTREE_BRIEF tells a worker what to do with the initiative map ([`0c50a19`](https://github.com/JLRoper/agent-worktree-gui/commit/0c50a1968ad845fa47cf7eb555faf4fc418a1f11))

### Docs & tests

- docs: render the changelog - 640 releases ([`d740371`](https://github.com/JLRoper/agent-worktree-gui/commit/d740371e9c9d2e228834c59d624aafe504580bb8))
- docs: the landing note for 1.124.0 - the Hot Agent search is in the header, behind a hand and a pen ([`da5d834`](https://github.com/JLRoper/agent-worktree-gui/commit/da5d834c3897d16a89397ddd166529815f264b9f))
- test: the tier's headless proof, and the card's words follow the level ([`a9c897f`](https://github.com/JLRoper/agent-worktree-gui/commit/a9c897fe5f797fb28284d6da8956b486ab2220a9))

### Other

- chore: 1.125.0 - the version this landing carries ([`2b3a599`](https://github.com/JLRoper/agent-worktree-gui/commit/2b3a5991f87b5d428198c945067210478f5da02d))

## v1.124.0 — 2026-11-19 · 4 commits

[`1026bbf`](https://github.com/JLRoper/agent-worktree-gui/commit/1026bbf162e148363cbe15b22a55ea92fcb756f3) · [compare v1.123.1...v1.124.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.123.1...v1.124.0)

### Added

- feat: move the Hot Agent search into the floating header, behind a drawn hand and pen ([`620b8ac`](https://github.com/JLRoper/agent-worktree-gui/commit/620b8acefea91ef80a8f7b46c063d4695c0f9dde))

### Docs & tests

- docs: render the changelog - 639 releases ([`14c1ff5`](https://github.com/JLRoper/agent-worktree-gui/commit/14c1ff54d5910dbfbc8cd7e1820b5f4a30a7ad56))
- docs: the landing note for 1.123.1 - the pick reads the glued shorthand and a numbered pick's own words ([`729770c`](https://github.com/JLRoper/agent-worktree-gui/commit/729770c96773d009f15ab35ffb2ca4e02e0e9635))

### Other

- chore: 1.124.0 - the version this landing carries ([`1026bbf`](https://github.com/JLRoper/agent-worktree-gui/commit/1026bbf162e148363cbe15b22a55ea92fcb756f3))

## v1.123.1 — 2026-11-19 · 5 commits

[`a3cbc8a`](https://github.com/JLRoper/agent-worktree-gui/commit/a3cbc8af3ec595cad7d0f31cb45d1f4e41c4a6f2) · [compare v1.123.0...v1.123.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.123.0...v1.123.1)

### Fixed

- fix: read the glued pick and carry a numbered pick's own words with the option ([`1e36638`](https://github.com/JLRoper/agent-worktree-gui/commit/1e36638b6162d67c4e94c775a2bba95f61da2d45))

### Docs & tests

- docs: render the changelog - 638 releases ([`b7b2df2`](https://github.com/JLRoper/agent-worktree-gui/commit/b7b2df29c6083d07e37a827b0b277f6d07868dd4))
- docs: the landing note for 1.123.0 - a collision, on both rows, ruled by the reader ([`467fe21`](https://github.com/JLRoper/agent-worktree-gui/commit/467fe21de1ee065d1c70f45e75231514d3e25eb6))

### Other

- Name the fixture tree relatively, and allow the landing note main arrived with ([`6810969`](https://github.com/JLRoper/agent-worktree-gui/commit/6810969dffd0983384fb03d3e4e89c5ec0e7f056))
- chore: 1.123.1 - the version this landing carries ([`a3cbc8a`](https://github.com/JLRoper/agent-worktree-gui/commit/a3cbc8af3ec595cad7d0f31cb45d1f4e41c4a6f2))

## v1.123.0 — 2026-11-19 · 7 commits

[`80262a7`](https://github.com/JLRoper/agent-worktree-gui/commit/80262a7a441c4c61a2134a76e1e5fd42c5263ce0) · [compare v1.122.0...v1.123.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.122.0...v1.123.0)

### Docs & tests

- docs: render the changelog - 637 releases ([`1de0cd0`](https://github.com/JLRoper/agent-worktree-gui/commit/1de0cd04ddd372d802240732d2e03f79ae8fd112))
- docs: the landing note for 1.122.0 - the search reads every assistant ([`c4c3256`](https://github.com/JLRoper/agent-worktree-gui/commit/c4c32566272953b8e6c0d81d84498860ef79af29))

### Other

- Detect two live runs stepping on each other, with the evidence ([`6dbcc1d`](https://github.com/JLRoper/agent-worktree-gui/commit/6dbcc1df5d2de8823481e303d48d3cad00e2c93c))
- Surface a collision on both rows and as the fourth Human kind ([`d7f1fdb`](https://github.com/JLRoper/agent-worktree-gui/commit/d7f1fdb52f238d658b71bed8227feb055e6a9be1))
- Prove the collision headless: both rows, the badge, H, the ruling, the re-detection ([`dd4945f`](https://github.com/JLRoper/agent-worktree-gui/commit/dd4945f2262ed25132100639fd22ca2aa4c4d0eb))
- Fix the badge for a kind the lane cannot name, and stop the quiet title lying ([`1461197`](https://github.com/JLRoper/agent-worktree-gui/commit/146119754a3be8ead25a2d81727e8c701635ea89))
- chore: 1.123.0 - the version this landing carries ([`80262a7`](https://github.com/JLRoper/agent-worktree-gui/commit/80262a7a441c4c61a2134a76e1e5fd42c5263ce0))

## v1.122.0 — 2026-11-19 · 6 commits

[`69453fa`](https://github.com/JLRoper/agent-worktree-gui/commit/69453fadb78d0b58bf31d2d0aacb790bd8af9462) · [compare v1.121.0...v1.122.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.121.0...v1.122.0)

### Docs & tests

- docs: render the changelog - 636 releases ([`58efa4f`](https://github.com/JLRoper/agent-worktree-gui/commit/58efa4ff9c1d7da78f3238b3664c1f57e0bd479d))
- docs: the landing note for 1.121.0 - the branch name links to its repo ([`22942bb`](https://github.com/JLRoper/agent-worktree-gui/commit/22942bb6c38c6806af84a2ad2d1539b644653b56))
- test: count the reply box's own container query, not every @container in the file ([`1353b27`](https://github.com/JLRoper/agent-worktree-gui/commit/1353b27ee614192a70e5b432a448b9e5f56280b5))
- docs: the search pictures, re-rendered at 1440x900 ([`322d098`](https://github.com/JLRoper/agent-worktree-gui/commit/322d098c6fca6ffa840bbdbbebec1478c91fc592))

### Other

- Search every assistant's turns, not only the open tab ([`dad731b`](https://github.com/JLRoper/agent-worktree-gui/commit/dad731b6087fbde110aa4178cae7be940862c0dd))
- chore: 1.122.0 - the version this landing carries ([`69453fa`](https://github.com/JLRoper/agent-worktree-gui/commit/69453fadb78d0b58bf31d2d0aacb790bd8af9462))

## v1.121.0 — 2026-11-19 · 7 commits

[`a128083`](https://github.com/JLRoper/agent-worktree-gui/commit/a128083bb5b1c5d817f5cad4bfe8a85998d27b13) · [compare v1.120.0...v1.121.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.120.0...v1.121.0)

### Docs & tests

- docs: render the changelog - 635 releases ([`5ef1430`](https://github.com/JLRoper/agent-worktree-gui/commit/5ef143092aec9326f38c3a8a39a8c2dc22c54807))
- docs: the landing note for 1.120.0 - the initiative folds, the title card and the queued chip ([`dfe75ea`](https://github.com/JLRoper/agent-worktree-gui/commit/dfe75ea090fc55db833d3ec6d013b809e89ccd3f))
- test: run the chart's base-branch slice with the shared branch renderer ([`070e092`](https://github.com/JLRoper/agent-worktree-gui/commit/070e0926890c4ad3a2dae7c05ef032a9f86a8fe9))

### Other

- Pin the press rule's real precedence: a control in a folded card still acts on itself ([`079fdde`](https://github.com/JLRoper/agent-worktree-gui/commit/079fdde8929c11eee4e39528841e61a7d12407a9))
- The branch name links to its repo in the Initiatives tab, from the chart's own renderer ([`5fafc57`](https://github.com/JLRoper/agent-worktree-gui/commit/5fafc57cd08950e280c94c4849b31d549a2be6c1))
- verify: the initiative branch link, headless at 1440x900 ([`cffe6f0`](https://github.com/JLRoper/agent-worktree-gui/commit/cffe6f0a2a8c2b50546530de5097247e931b2ccd))
- chore: 1.121.0 - the version this landing carries ([`a128083`](https://github.com/JLRoper/agent-worktree-gui/commit/a128083bb5b1c5d817f5cad4bfe8a85998d27b13))

## v1.120.0 — 2026-11-19 · 6 commits

[`dc3ffcd`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3ffcd7d6bb23b7f79ec656b6f52a3051c6c8fa) · [compare v1.119.0...v1.120.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.119.0...v1.120.0)

### Docs & tests

- docs: render the changelog - 634 releases ([`fc240b0`](https://github.com/JLRoper/agent-worktree-gui/commit/fc240b00a83aac6cc212ea001f836cdcfbbbf45b))
- docs: the landing note for 1.119.0 - an Initiatives tab beside Role ([`1dcbb64`](https://github.com/JLRoper/agent-worktree-gui/commit/1dcbb646bde424eaff9e1ca73c972fb079ef28e0))

### Other

- Fold the initiative description and the title card, and count queued ([`b9ba1c9`](https://github.com/JLRoper/agent-worktree-gui/commit/b9ba1c9719f9c9f258f1f4e169173b5cce9029ef))
- Wait for the row's flash and the chart's chip instead of sampling a fixed tick ([`14dfa1d`](https://github.com/JLRoper/agent-worktree-gui/commit/14dfa1d5785cad642579dfaa61078b21e21388dc))
- Give a title card no description header: there is nothing inside it to fold ([`c6dc946`](https://github.com/JLRoper/agent-worktree-gui/commit/c6dc94696ec58bb4276944e1b8974d9e49839f40))
- chore: 1.120.0 - the version this landing carries ([`dc3ffcd`](https://github.com/JLRoper/agent-worktree-gui/commit/dc3ffcd7d6bb23b7f79ec656b6f52a3051c6c8fa))

## v1.119.0 — 2026-11-19 · 7 commits

[`b6bab51`](https://github.com/JLRoper/agent-worktree-gui/commit/b6bab51bbb0e22b75a49e26056252870070aa110) · [compare v1.118.0...v1.119.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.118.0...v1.119.0)

### Docs & tests

- docs: render the changelog - 633 releases ([`e8509c1`](https://github.com/JLRoper/agent-worktree-gui/commit/e8509c1785a6d3d97687499ef799bf1e97bcdec5))
- docs: the landing note for 1.118.0 - a switch per kind for the Human button ([`1945de9`](https://github.com/JLRoper/agent-worktree-gui/commit/1945de9e25a606f3f96d90bd2efaa09b49d20cde))

### Other

- The initiatives store, its endpoints and the question a move asks ([`89eff84`](https://github.com/JLRoper/agent-worktree-gui/commit/89eff845607de0c55ac3f0b054a04fb816e8e8fd))
- The chart's Initiative column ([`0c13286`](https://github.com/JLRoper/agent-worktree-gui/commit/0c13286a17e549c71b12e76521c860cfe929029f))
- The Initiatives tab beside Role, and the question a move asks ([`7369920`](https://github.com/JLRoper/agent-worktree-gui/commit/7369920031ac9a950db8f52ff2de3dce245c8ee5))
- The tests the tab moved: its pane in the list, its gate in the scripts, its fixtures off a drive letter ([`754deb7`](https://github.com/JLRoper/agent-worktree-gui/commit/754deb75f2d2382163e70c57fc385c94dc66b0be))
- chore: 1.119.0 - the version this landing carries ([`b6bab51`](https://github.com/JLRoper/agent-worktree-gui/commit/b6bab51bbb0e22b75a49e26056252870070aa110))

## v1.118.0 — 2026-11-18 · 3 commits

[`27ac2c2`](https://github.com/JLRoper/agent-worktree-gui/commit/27ac2c2c5ac12ec2e3a663b335940f5d28b80653) · [compare v1.117.0...v1.118.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.117.0...v1.118.0)

### Docs & tests

- docs: render the changelog - 632 releases ([`1eb336b`](https://github.com/JLRoper/agent-worktree-gui/commit/1eb336b0887dec4d4297eb6ea2dd63ecf129316f))
- docs: the landing note for 1.117.0 - the Hot Agent bolt on the header beside Human ([`d9fc871`](https://github.com/JLRoper/agent-worktree-gui/commit/d9fc87190ef6977b2faf82ada77ad5e681db4565))

### Other

- Human button: a toggle per kind, in settings ([`27ac2c2`](https://github.com/JLRoper/agent-worktree-gui/commit/27ac2c2c5ac12ec2e3a663b335940f5d28b80653))

## v1.117.0 — 2026-11-18 · 4 commits

[`8c27190`](https://github.com/JLRoper/agent-worktree-gui/commit/8c27190eec3e8920b88e171fa968d5c72d9c7159) · [compare v1.116.0...v1.117.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.116.0...v1.117.0)

### Docs & tests

- docs: render the changelog - 631 releases ([`818b5bb`](https://github.com/JLRoper/agent-worktree-gui/commit/818b5bb945f2e3048056c88139e99fdfdd77859e))
- docs: the landing note for 1.116.0 - the review lane, its mark, its count and its card ([`8828316`](https://github.com/JLRoper/agent-worktree-gui/commit/8828316dc3b85a9a581b54cc611f7ee6ebafb665))

### Other

- Draw the Hot Agent bolt on the header beside Human ([`e999dae`](https://github.com/JLRoper/agent-worktree-gui/commit/e999daed8f50022f43cb87f613dac6223102533f))
- chore: 1.117.0 - the version this landing carries ([`8c27190`](https://github.com/JLRoper/agent-worktree-gui/commit/8c27190eec3e8920b88e171fa968d5c72d9c7159))

## v1.116.0 — 2026-11-18 · 7 commits

[`c687b03`](https://github.com/JLRoper/agent-worktree-gui/commit/c687b0385c123216339395bb6dc1e30faf614639) · [compare v1.115.2...v1.116.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.115.2...v1.116.0)

### Added

- feat(review): the delivery store and the settle seam ([`785cdf2`](https://github.com/JLRoper/agent-worktree-gui/commit/785cdf20e16f3b828536668ebb68fd620697f187))
- feat(review): the amber mark, the count, the card and the Human rotation's third kind ([`8923667`](https://github.com/JLRoper/agent-worktree-gui/commit/8923667f86ad30da1f68ecf93c07a9e7b540b86a))

### Fixed

- fix(review): read the lane through typeof at every call site ([`fd23eec`](https://github.com/JLRoper/agent-worktree-gui/commit/fd23eec23a6c622d399e9ce5418f23a6b29cb010))
- fix(test): the lane's fixtures name a temp tree, not this machine's folder ([`5b99eee`](https://github.com/JLRoper/agent-worktree-gui/commit/5b99eee0535167b3fced50c35c503c12908e5d60))

### Docs & tests

- docs: render the changelog - 630 releases ([`a888448`](https://github.com/JLRoper/agent-worktree-gui/commit/a888448f5f26f20462198835c63f1badd9c546b0))
- docs: the landing note for 1.115.2 - the hold counts owed words, not characters ([`c024f6e`](https://github.com/JLRoper/agent-worktree-gui/commit/c024f6e7bcbee0745653f3fa61a8063f094d3770))

### Other

- chore: 1.116.0 - the version this landing carries ([`c687b03`](https://github.com/JLRoper/agent-worktree-gui/commit/c687b0385c123216339395bb6dc1e30faf614639))

## v1.115.2 — 2026-11-18 · 6 commits

[`dd298a6`](https://github.com/JLRoper/agent-worktree-gui/commit/dd298a662f65a8b72ba7510e94183dfa67a73e99) · [compare v1.115.1...v1.115.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.115.1...v1.115.2)

### Fixed

- fix(console): the hold counts owed words, not characters ([`158a5e9`](https://github.com/JLRoper/agent-worktree-gui/commit/158a5e9518c38e816cc395e5c885af69828a0bd0))

### Docs & tests

- docs: render the changelog - 629 releases ([`bf66fb8`](https://github.com/JLRoper/agent-worktree-gui/commit/bf66fb818a21373625dfa080e2bd91cd4775475e))
- docs: the landing note for 1.115.0 and 1.115.1 - the Hot Agent search, and the landing it had to hold ([`ee8b4f7`](https://github.com/JLRoper/agent-worktree-gui/commit/ee8b4f77b92cacc018675ef8f80ba14e86595510))
- test(console): measure what the console holds, not only what it draws ([`a57d497`](https://github.com/JLRoper/agent-worktree-gui/commit/a57d49749b8267f409d46b5f5b6ae6ad4b8fdc52))
- docs(console): the page's own comment says the hold waits on a word ([`25190bd`](https://github.com/JLRoper/agent-worktree-gui/commit/25190bd8bfdf8ac82987beb63fb742410fcd2176))

### Other

- chore: 1.115.2 - the version this landing carries ([`dd298a6`](https://github.com/JLRoper/agent-worktree-gui/commit/dd298a662f65a8b72ba7510e94183dfa67a73e99))

## v1.115.1 — 2026-11-18 · 3 commits

[`bc08c36`](https://github.com/JLRoper/agent-worktree-gui/commit/bc08c36eb823a08f7503042a411a680f80b8da89) · [compare v1.115.0...v1.115.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.115.0...v1.115.1)

### Fixed

- fix(search): the landing holds while the board repaints, and the flash is state first ([`f3273c9`](https://github.com/JLRoper/agent-worktree-gui/commit/f3273c95d0b758be11166e9053a856dfb0345d81))

### Docs & tests

- docs: render the changelog - 628 releases ([`286b5bf`](https://github.com/JLRoper/agent-worktree-gui/commit/286b5bfdd1aa356ca1bc1abd9cf971e43fd0d1cb))

### Other

- chore: 1.115.1 - the version this landing carries ([`bc08c36`](https://github.com/JLRoper/agent-worktree-gui/commit/bc08c36eb823a08f7503042a411a680f80b8da89))

## v1.115.0 — 2026-11-18 · 4 commits

[`ef815eb`](https://github.com/JLRoper/agent-worktree-gui/commit/ef815ebe5a9d128e5e04205b2ba26bd56114f47c) · [compare v1.114.3...v1.115.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.114.3...v1.115.0)

### Added

- feat(search): the Hot Agent search - the turns you wrote to workers ([`d3a4a2e`](https://github.com/JLRoper/agent-worktree-gui/commit/d3a4a2e435d9dc7ac3b1bf3b700bd40b424b8adb))

### Docs & tests

- docs: render the changelog - 627 releases ([`88f8b9b`](https://github.com/JLRoper/agent-worktree-gui/commit/88f8b9b4415b4f6415e5e8a2246788d31f7a248d))
- docs: the landing note for 1.114.3 - the list follows the walk ([`dbd48d5`](https://github.com/JLRoper/agent-worktree-gui/commit/dbd48d5e736b89e71dec0b49cd48b9e489ba0718))

### Other

- chore: 1.115.0 - the version this landing carries ([`ef815eb`](https://github.com/JLRoper/agent-worktree-gui/commit/ef815ebe5a9d128e5e04205b2ba26bd56114f47c))

## v1.114.3 — 2026-11-17 · 3 commits

[`c1c16a1`](https://github.com/JLRoper/agent-worktree-gui/commit/c1c16a14db7ad4ab73d1fb087f8f65f99d19e148) · [compare v1.114.2...v1.114.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.114.2...v1.114.3)

### Fixed

- fix(assistant-search): the popover's own scroller follows the keyboard walk ([`cf5f10e`](https://github.com/JLRoper/agent-worktree-gui/commit/cf5f10e3aafed1a7765546b18213b0c833462716))

### Docs & tests

- docs: render the changelog - 626 releases ([`c1b68d6`](https://github.com/JLRoper/agent-worktree-gui/commit/c1b68d6941594aae099b6b8c519368fdaa63f308))

### Other

- chore: 1.114.3 - the version this landing carries ([`c1c16a1`](https://github.com/JLRoper/agent-worktree-gui/commit/c1c16a14db7ad4ab73d1fb087f8f65f99d19e148))

## v1.114.2 — 2026-11-17 · 3 commits

[`6a947fc`](https://github.com/JLRoper/agent-worktree-gui/commit/6a947fc6d134eaf0b6c1d64339e480eb5c029104) · [compare v1.114.1...v1.114.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.114.1...v1.114.2)

### Fixed

- fix(open-file): a clarify link opens a report from a scratch root ([`9fae910`](https://github.com/JLRoper/agent-worktree-gui/commit/9fae910513cb93cb8e737745a5ae4350f769aa12))

### Docs & tests

- docs: render the changelog - 625 releases ([`1b5524f`](https://github.com/JLRoper/agent-worktree-gui/commit/1b5524fdaf62829eaefd9ad99a12081972e86993))

### Other

- chore: 1.114.2 - the version this landing carries ([`6a947fc`](https://github.com/JLRoper/agent-worktree-gui/commit/6a947fc6d134eaf0b6c1d64339e480eb5c029104))

## v1.114.1 — 2026-11-17 · 3 commits

[`0faf5d1`](https://github.com/JLRoper/agent-worktree-gui/commit/0faf5d13fe605d35a3e159b7ea1b56a6d5a9875c) · [compare v1.114.0...v1.114.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.114.0...v1.114.1)

### Fixed

- fix(console): correct a grown console's tail in the task that grew it ([`0faf5d1`](https://github.com/JLRoper/agent-worktree-gui/commit/0faf5d13fe605d35a3e159b7ea1b56a6d5a9875c))

### Docs & tests

- docs: render the changelog - 624 releases ([`8e1ae4a`](https://github.com/JLRoper/agent-worktree-gui/commit/8e1ae4a1f5bffee0484a50381a889f1387f0b755))
- docs: the landing note for 1.114.0 - the step list folds what cannot bite ([`8178972`](https://github.com/JLRoper/agent-worktree-gui/commit/8178972fad9e840af148e7a40c0cd24f62c4dbde))

## v1.114.0 — 2026-11-17 · 4 commits

[`9a2e92e`](https://github.com/JLRoper/agent-worktree-gui/commit/9a2e92e2bf7a250c5bf0d00cf421c0c0eebbef3e) · [compare v1.113.2...v1.114.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.113.2...v1.114.0)

### Fixed

- fix(approval): the step list splits on the shell's separators and folds what cannot bite ([`222d9ab`](https://github.com/JLRoper/agent-worktree-gui/commit/222d9ab9c1889b0f55cdb9bb189e429b0c618938))

### Docs & tests

- docs: render the changelog - 623 releases ([`88ec3e9`](https://github.com/JLRoper/agent-worktree-gui/commit/88ec3e9baeddd1f9d14f34df1eed0832326b6936))
- docs: the landing note for 1.113.2 - newest first, and a click away closes it ([`4a66bbb`](https://github.com/JLRoper/agent-worktree-gui/commit/4a66bbb40e86c952ac5c0b88331344579c7a7ec9))

### Other

- chore: 1.114.0 - the version this landing carries ([`9a2e92e`](https://github.com/JLRoper/agent-worktree-gui/commit/9a2e92e2bf7a250c5bf0d00cf421c0c0eebbef3e))

## v1.113.2 — 2026-11-17 · 3 commits

[`5c0fd96`](https://github.com/JLRoper/agent-worktree-gui/commit/5c0fd9691b72e6e853d249d5ede493c24a7b9e86) · [compare v1.113.1...v1.113.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.113.1...v1.113.2)

### Added

- feat: the search list reads newest first, and a click away closes it ([`174d1b5`](https://github.com/JLRoper/agent-worktree-gui/commit/174d1b55ddcb96ce11e9389de0b52d588673d1b5))

### Docs & tests

- docs: render the changelog - 622 releases ([`3535412`](https://github.com/JLRoper/agent-worktree-gui/commit/3535412cbb8c4452c8c6eaf9d7d1eae053bb3148))

### Other

- chore: 1.113.2 - the version this landing carries ([`5c0fd96`](https://github.com/JLRoper/agent-worktree-gui/commit/5c0fd9691b72e6e853d249d5ede493c24a7b9e86))

## v1.113.1 — 2026-11-17 · 4 commits

[`facb30e`](https://github.com/JLRoper/agent-worktree-gui/commit/facb30e6c5ccc815bd14ff3eff92012900b58534) · [compare v1.113.0...v1.113.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.113.0...v1.113.1)

### Fixed

- fix(console): a tool card waits for everything ahead of it, not just a thought ([`85a422f`](https://github.com/JLRoper/agent-worktree-gui/commit/85a422f462eeba5b602975576fdcaa1083d9353e))

### Docs & tests

- docs: render the changelog - 621 releases ([`1e471b3`](https://github.com/JLRoper/agent-worktree-gui/commit/1e471b3749b82f0ff893da46bcd24ae08d5967b1))
- docs: the landing note for 1.113.0 - one count, and the keys walk it ([`97664e9`](https://github.com/JLRoper/agent-worktree-gui/commit/97664e99c897290f4f2e30fde1e81fd0791830a8))

### Other

- chore: 1.113.1 - the version this landing carries ([`facb30e`](https://github.com/JLRoper/agent-worktree-gui/commit/facb30e6c5ccc815bd14ff3eff92012900b58534))

## v1.113.0 — 2026-11-16 · 5 commits

[`76dec4d`](https://github.com/JLRoper/agent-worktree-gui/commit/76dec4d8a26698128e3826a6eb80b28f093f68a9) · [compare v1.112.2...v1.113.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.112.2...v1.113.0)

### Docs & tests

- docs: render the changelog - 620 releases ([`d93265c`](https://github.com/JLRoper/agent-worktree-gui/commit/d93265cb45e02fdb3d57228d57b2cb2c9641bbf5))
- docs: render the changelog - 620 releases ([`e791f8a`](https://github.com/JLRoper/agent-worktree-gui/commit/e791f8a5033be6b9916eab2f48c5f4e415982016))
- docs: the landing note for 1.112.2 - the Prompt tab written as a page ([`7680be3`](https://github.com/JLRoper/agent-worktree-gui/commit/7680be32a863990e7a1079341cc9f9401789c45f))

### Other

- assistant search: one count, and Down steps the match it counts ([`f87875d`](https://github.com/JLRoper/agent-worktree-gui/commit/f87875dfd6aeeab71fd8207c3d54e38d23bf0727))
- chore: 1.113.0 - the version this landing carries ([`76dec4d`](https://github.com/JLRoper/agent-worktree-gui/commit/76dec4d8a26698128e3826a6eb80b28f093f68a9))

## v1.112.2 — 2026-11-16 · 4 commits

[`bed1111`](https://github.com/JLRoper/agent-worktree-gui/commit/bed1111dbe5a497b4232bed8dacea5951b33eead) · [compare v1.112.1...v1.112.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.112.1...v1.112.2)

### Docs & tests

- docs: render the changelog - 619 releases ([`bec8a9b`](https://github.com/JLRoper/agent-worktree-gui/commit/bec8a9b3254042233715226f994be860ecc5eabb))
- docs: the landing note for 1.112.1 - the report pile pruned and indexed ([`c1262f0`](https://github.com/JLRoper/agent-worktree-gui/commit/c1262f07b41a12710324e4fde045e88743522f90))

### Other

- Write the Prompt tab as a page a reader can open cold ([`46f2c43`](https://github.com/JLRoper/agent-worktree-gui/commit/46f2c433444f92d3b261417bbc6cd0e82866d17b))
- chore: 1.112.2 - the version this landing carries ([`bed1111`](https://github.com/JLRoper/agent-worktree-gui/commit/bed1111dbe5a497b4232bed8dacea5951b33eead))

## v1.112.1 — 2026-11-16 · 7 commits

[`eb69d9b`](https://github.com/JLRoper/agent-worktree-gui/commit/eb69d9b9f7da5148a14daa2e4090b5631a2f379b) · [compare v1.112.0...v1.112.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.112.0...v1.112.1)

### Docs & tests

- docs: render the changelog - 618 releases ([`9bbf029`](https://github.com/JLRoper/agent-worktree-gui/commit/9bbf0291692664834cef24c29eaedf5df36a0ddf))
- docs: render the changelog - 618 releases ([`74d1be5`](https://github.com/JLRoper/agent-worktree-gui/commit/74d1be55fa8399672777a69114512f681fdc217a))
- docs: the landing note for 1.112.0 - the keyboard search and what proved it ([`6177a99`](https://github.com/JLRoper/agent-worktree-gui/commit/6177a99a9944dd361f0f8a9b776b358057c1b358))

### Other

- chore: allow the two absolute paths main already carried, so the push gate can run ([`41b6bd7`](https://github.com/JLRoper/agent-worktree-gui/commit/41b6bd73c4c409f79ce65d041652e98a63450c74))
- Let a push from main pass the absolute-paths gate again ([`789c1d2`](https://github.com/JLRoper/agent-worktree-gui/commit/789c1d2e4e9ad8e1b823f109f8b5f1db6d2e4b6b))
- Prune the generated report pile and index what stays ([`e631a11`](https://github.com/JLRoper/agent-worktree-gui/commit/e631a11651d1f365cee2b19c9bcc0fbcd18f21d5))
- chore: 1.112.1 - the version this landing carries ([`eb69d9b`](https://github.com/JLRoper/agent-worktree-gui/commit/eb69d9b9f7da5148a14daa2e4090b5631a2f379b))

## v1.112.0 — 2026-11-16 · 6 commits

[`59784ba`](https://github.com/JLRoper/agent-worktree-gui/commit/59784ba058238685a4e4a45306277ddcf25d5e1e) · [compare v1.111.1...v1.112.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.111.1...v1.112.0)

### Added

- feat: the assistant search runs on the keyboard alone ([`6f08b88`](https://github.com/JLRoper/agent-worktree-gui/commit/6f08b88120b181e179a579ad80ce2599b71e7383))

### Docs & tests

- docs: render the changelog - 617 releases ([`3d3874d`](https://github.com/JLRoper/agent-worktree-gui/commit/3d3874db69bf5368936b4b55f310c0e5a65783d1))
- docs: render the changelog - 617 releases ([`a9a12bb`](https://github.com/JLRoper/agent-worktree-gui/commit/a9a12bbc16bccf1304f3b34bafea0e79d38490f4))
- docs: the landing note for 1.111.1 - the report card paragraph and its proof ([`fe6d580`](https://github.com/JLRoper/agent-worktree-gui/commit/fe6d580e6bbae42a5906edb11e24944b6ff63844))
- docs: the landing note says what the base push met, which was no hook ([`8c4abd2`](https://github.com/JLRoper/agent-worktree-gui/commit/8c4abd2e1ff0c59fad5dad08fc346c3080392cab))

### Other

- chore: 1.112.0 - the version this landing carries ([`59784ba`](https://github.com/JLRoper/agent-worktree-gui/commit/59784ba058238685a4e4a45306277ddcf25d5e1e))

## v1.111.1 — 2026-11-16 · 5 commits

[`7df43a1`](https://github.com/JLRoper/agent-worktree-gui/commit/7df43a1a87137d8c4338f17473739e72959fb8cd) · [compare v1.111.0...v1.111.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.111.0...v1.111.1)

### Fixed

- fix: the worker brief says a finding arrives as a report and a card ([`6a818a2`](https://github.com/JLRoper/agent-worktree-gui/commit/6a818a2fc2b8bcbfc5b992cb0518dc4ff3f81e64))

### Docs & tests

- docs: render the changelog - 616 releases ([`d7ac312`](https://github.com/JLRoper/agent-worktree-gui/commit/d7ac312e2511406062c734e4469bd6e2fc6b8242))
- docs: render the changelog - 616 releases ([`f891968`](https://github.com/JLRoper/agent-worktree-gui/commit/f891968d0db8a93ee12a008ee0a526865963a2ca))
- docs: the landing note for 1.111.0 - the held reply, its three defects and what proved it ([`af10155`](https://github.com/JLRoper/agent-worktree-gui/commit/af10155043e361c1988e1ec47b448f4a6ebd301b))

### Other

- chore: 1.111.1 - the version this landing carries ([`7df43a1`](https://github.com/JLRoper/agent-worktree-gui/commit/7df43a1a87137d8c4338f17473739e72959fb8cd))

## v1.111.0 — 2026-11-16 · 3 commits

[`c82657d`](https://github.com/JLRoper/agent-worktree-gui/commit/c82657d758cdf87534efbeb4a9b5704507ef6507) · [compare v1.110.0...v1.111.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.110.0...v1.111.0)

### Added

- feat: a reply queued behind a live turn survives the panel, in arrival order, once ([`fd58f93`](https://github.com/JLRoper/agent-worktree-gui/commit/fd58f93a37719a0d737faa58cf1e0ab1fb1f3738))

### Docs & tests

- docs: render the changelog - 615 releases ([`12443a0`](https://github.com/JLRoper/agent-worktree-gui/commit/12443a06ec3af13402672e6b5623e46b0fbebddc))

### Other

- chore: 1.111.0 - the version this landing carries ([`c82657d`](https://github.com/JLRoper/agent-worktree-gui/commit/c82657d758cdf87534efbeb4a9b5704507ef6507))

## v1.110.0 — 2026-11-16 · 4 commits

[`0c25091`](https://github.com/JLRoper/agent-worktree-gui/commit/0c25091584e1b3585a94ef5b68c663b968ff02ea) · [compare v1.109.0...v1.110.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.109.0...v1.110.0)

### Docs & tests

- docs: render the changelog - 614 releases ([`6a7a6bc`](https://github.com/JLRoper/agent-worktree-gui/commit/6a7a6bcbb10f5fafd5ca30f8626aab8be5cf8c6d))
- docs: the two page roots, proved over real HTTP, and a correction to the row ([`836114d`](https://github.com/JLRoper/agent-worktree-gui/commit/836114d1777339060304e37f41bc311c460d32ee))

### Other

- the docs pages are served from docs/ and docs/reviews/, not from a 43 MB copy ([`c994872`](https://github.com/JLRoper/agent-worktree-gui/commit/c994872e692dbfb7dc6b6fee7dc69d8677576917))
- chore: 1.110.0 - the version this landing carries ([`0c25091`](https://github.com/JLRoper/agent-worktree-gui/commit/0c25091584e1b3585a94ef5b68c663b968ff02ea))

## v1.109.0 — 2026-11-16 · 3 commits

[`3868f80`](https://github.com/JLRoper/agent-worktree-gui/commit/3868f805c5f670bd8fb38dc2dcaba7e49aebb966) · [compare v1.108.0...v1.109.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.108.0...v1.109.0)

### Docs & tests

- docs: render the changelog - 613 releases ([`ed3a23d`](https://github.com/JLRoper/agent-worktree-gui/commit/ed3a23d4e9f25d3b283449999a8e0a002c2811a2))

### Other

- per-row base branches: a project can name its environments ([`c7ce38b`](https://github.com/JLRoper/agent-worktree-gui/commit/c7ce38b28af2d914abd5271eac45bc988d61d3d0))
- chore: 1.109.0 - the version this landing carries ([`3868f80`](https://github.com/JLRoper/agent-worktree-gui/commit/3868f805c5f670bd8fb38dc2dcaba7e49aebb966))

## v1.108.0 — 2026-11-16 · 5 commits

[`fff2132`](https://github.com/JLRoper/agent-worktree-gui/commit/fff213211faaa377732365cf376507f46f2aad8c) · [compare v1.107.0...v1.108.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.107.0...v1.108.0)

### Added

- feat: the docs mirror is a copy the route makes, not one a hand keeps ([`736a817`](https://github.com/JLRoper/agent-worktree-gui/commit/736a817522d44d4ce19eadead9604cfa02e2a349))

### Docs & tests

- test: the summary's fixtures name no folder on this machine ([`2d6bf05`](https://github.com/JLRoper/agent-worktree-gui/commit/2d6bf05ba92c0dae46ebafdae891b370066c10e6))
- docs: render the changelog - 612 releases ([`5e4d740`](https://github.com/JLRoper/agent-worktree-gui/commit/5e4d74092dbb3ebfb373ab0ef0a1d9c9b53ab1ad))
- docs: the approval card's summary, and what was run ([`9656070`](https://github.com/JLRoper/agent-worktree-gui/commit/96560703aba5e05739cdad74dcd8f6a0819a0cd5))

### Other

- chore: 1.108.0 - the version this landing carries ([`fff2132`](https://github.com/JLRoper/agent-worktree-gui/commit/fff213211faaa377732365cf376507f46f2aad8c))

## v1.107.0 — 2026-11-16 · 3 commits

[`8233aa2`](https://github.com/JLRoper/agent-worktree-gui/commit/8233aa23b1e8e3a907ab2024626617dee198f533) · [compare v1.106.1...v1.107.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.106.1...v1.107.0)

### Added

- feat: the approval card says what the command will do, above the command ([`71178c9`](https://github.com/JLRoper/agent-worktree-gui/commit/71178c904744851da081ce715bd7f20b95f50eca))

### Docs & tests

- docs: render the changelog - 611 releases ([`b00da14`](https://github.com/JLRoper/agent-worktree-gui/commit/b00da14014596cb3388de3c540eb90395b13cc58))

### Other

- chore: 1.107.0 - the version this landing carries ([`8233aa2`](https://github.com/JLRoper/agent-worktree-gui/commit/8233aa23b1e8e3a907ab2024626617dee198f533))

## v1.106.1 — 2026-11-16 · 4 commits

[`4d8543c`](https://github.com/JLRoper/agent-worktree-gui/commit/4d8543ce08ee7ec7705b66c5b6579791c5171997) · [compare v1.106.0...v1.106.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.106.0...v1.106.1)

### Fixed

- fix(chart): the guide column is the fold's axis, one 16px step per depth ([`94d1467`](https://github.com/JLRoper/agent-worktree-gui/commit/94d1467e668d0a53f46bc52c0a1517779736a27f))

### Docs & tests

- docs: render the changelog - 610 releases ([`1aa6ca4`](https://github.com/JLRoper/agent-worktree-gui/commit/1aa6ca400f92a4fe6c61eb599cb7d7cd25134323))
- docs: the chart's guide before and after, at 1440x900 ([`318df7b`](https://github.com/JLRoper/agent-worktree-gui/commit/318df7b6aceb299700f28dab475e59499cd5d3e5))

### Other

- chore: 1.106.1 - the version this landing carries ([`4d8543c`](https://github.com/JLRoper/agent-worktree-gui/commit/4d8543ce08ee7ec7705b66c5b6579791c5171997))

## v1.106.0 — 2026-11-15 · 4 commits

[`8ddca9d`](https://github.com/JLRoper/agent-worktree-gui/commit/8ddca9d60d32e7a86577561864872367a439f866) · [compare v1.105.3...v1.106.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.105.3...v1.106.0)

### Added

- feat: the cleanup chip - a plan on the first press, an apply on the second, and the page that says why ([`4ab7c89`](https://github.com/JLRoper/agent-worktree-gui/commit/4ab7c897a62257d169a34b5c836ca63ba0d17ce8))

### Docs & tests

- docs: the diff card before and after, at 1440x900 ([`310802d`](https://github.com/JLRoper/agent-worktree-gui/commit/310802d8d7e5f5b91c25d37bdbb29e69230d4e2c))
- docs: render the changelog - 609 releases ([`76a19a7`](https://github.com/JLRoper/agent-worktree-gui/commit/76a19a7bf81169dcf9375f6e3d7b3e58379112f1))

### Other

- chore: 1.106.0 - the version this landing carries ([`8ddca9d`](https://github.com/JLRoper/agent-worktree-gui/commit/8ddca9d60d32e7a86577561864872367a439f866))

## v1.105.3 — 2026-11-14 · 3 commits

[`774d135`](https://github.com/JLRoper/agent-worktree-gui/commit/774d135dd838a1b4d09da93ba90c2f9d44f2366c) · [compare v1.105.2...v1.105.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.105.2...v1.105.3)

### Fixed

- fix(console): an unchanged diff line fills both columns ([`9fe40fd`](https://github.com/JLRoper/agent-worktree-gui/commit/9fe40fd210534a2d0e9246f1fc500cef89972325))

### Docs & tests

- docs: render the changelog - 608 releases ([`02913f5`](https://github.com/JLRoper/agent-worktree-gui/commit/02913f5637864c3c5c8b02a83b158b95a9033179))

### Other

- chore: 1.105.3 - the version this landing carries ([`774d135`](https://github.com/JLRoper/agent-worktree-gui/commit/774d135dd838a1b4d09da93ba90c2f9d44f2366c))

## v1.105.2 — 2026-11-14 · 3 commits

[`4a125a6`](https://github.com/JLRoper/agent-worktree-gui/commit/4a125a698164a3f0acca756aa3c3bce32c7c9b3d) · [compare v1.105.1...v1.105.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.105.1...v1.105.2)

### Fixed

- fix(console): the eight streaming lag causes, each one measured ([`a4232a6`](https://github.com/JLRoper/agent-worktree-gui/commit/a4232a664b60e0c9359599bc075c425d8021a111))

### Docs & tests

- docs: render the changelog - 607 releases ([`c65d4af`](https://github.com/JLRoper/agent-worktree-gui/commit/c65d4afd559f099ca07cb8ee2af904f75535ac8e))

### Other

- chore: 1.105.2 - the version this landing carries ([`4a125a6`](https://github.com/JLRoper/agent-worktree-gui/commit/4a125a698164a3f0acca756aa3c3bce32c7c9b3d))

## v1.105.1 — 2026-11-14 · 3 commits

[`ce6856b`](https://github.com/JLRoper/agent-worktree-gui/commit/ce6856b62f1635f2962ffaa9a06bf2cc23b30389) · [compare v1.105.0...v1.105.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.105.0...v1.105.1)

### Docs & tests

- docs: render the changelog - 606 releases ([`e7109ce`](https://github.com/JLRoper/agent-worktree-gui/commit/e7109ced955f0e3c427c0ad64a3a48984695dbab))
- test: take the flash capture while the pulse is on the row ([`9f557c4`](https://github.com/JLRoper/agent-worktree-gui/commit/9f557c4c3e5e385d125fbf189b19e8c1e6961664))

### Other

- chore: 1.105.1 - the version this landing carries ([`ce6856b`](https://github.com/JLRoper/agent-worktree-gui/commit/ce6856b62f1635f2962ffaa9a06bf2cc23b30389))

## v1.105.0 — 2026-11-14 · 3 commits

[`e222e63`](https://github.com/JLRoper/agent-worktree-gui/commit/e222e6321ea023d1eaa01e3ba094bbf853d4b846) · [compare v1.103.1...v1.105.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.103.1...v1.105.0)

### Added

- feat: task ids link to their queue row, and the owner chip opens that chat ([`8a095bd`](https://github.com/JLRoper/agent-worktree-gui/commit/8a095bddc67e9954875250a7b7c3736a380ec33e))

### Docs & tests

- docs: render the changelog - 605 releases ([`5db6a4b`](https://github.com/JLRoper/agent-worktree-gui/commit/5db6a4b07de5632cd2160e668bd4dc93ec731862))

### Other

- chore: 1.105.0 - the version this landing carries ([`e222e63`](https://github.com/JLRoper/agent-worktree-gui/commit/e222e6321ea023d1eaa01e3ba094bbf853d4b846))

## v1.103.1 — 2026-11-14 · 3 commits

[`4676a93`](https://github.com/JLRoper/agent-worktree-gui/commit/4676a934fa933fedf41b9d0d6c695c1715d84dc1) · [compare v1.103.0...v1.103.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.103.0...v1.103.1)

### Fixed

- fix: withhold the board's frames while the boot pass is still walking it ([`feb4f35`](https://github.com/JLRoper/agent-worktree-gui/commit/feb4f359eb790eaf256dd8109f29d133e3745970))

### Docs & tests

- docs: render the changelog - 604 releases ([`6200ddb`](https://github.com/JLRoper/agent-worktree-gui/commit/6200ddbf38c7292fcd71809d76f9760465d356fd))

### Other

- chore: 1.103.1 - the version this landing carries ([`4676a93`](https://github.com/JLRoper/agent-worktree-gui/commit/4676a934fa933fedf41b9d0d6c695c1715d84dc1))

## v1.103.0 — 2026-11-14 · 3 commits

[`b0d2dad`](https://github.com/JLRoper/agent-worktree-gui/commit/b0d2dad801c2ac899d8bf119402a03a561e8887f) · [compare v1.102.2...v1.103.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.102.2...v1.103.0)

### Docs & tests

- docs: render the changelog - 603 releases ([`ccf00f4`](https://github.com/JLRoper/agent-worktree-gui/commit/ccf00f41a9115860fd8c521710a95d293d3420c8))

### Other

- console: the command card's inside padding, top and bottom ([`676a3e2`](https://github.com/JLRoper/agent-worktree-gui/commit/676a3e2891243de6579b33389c904eaee3c2de7e))
- chore: 1.103.0 - the version this landing carries ([`b0d2dad`](https://github.com/JLRoper/agent-worktree-gui/commit/b0d2dad801c2ac899d8bf119402a03a561e8887f))

## v1.102.2 — 2026-11-14 · 6 commits

[`15e1839`](https://github.com/JLRoper/agent-worktree-gui/commit/15e1839ffc9ef1d8c3c99c089b9fee278d56fc85) · [compare v1.102.1...v1.102.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.102.1...v1.102.2)

### Fixed

- fix(chart): the same rule closes the right edge, and the action column keeps its room ([`344d257`](https://github.com/JLRoper/agent-worktree-gui/commit/344d257c6f7ad8b21ab5e86688f66bc712b7f853))

### Docs & tests

- docs: render the changelog - 602 releases ([`bc08bb7`](https://github.com/JLRoper/agent-worktree-gui/commit/bc08bb7d46537e96c03eee30ed9b359d96bbf3c2))
- docs: render the changelog - 602 releases ([`4dceedd`](https://github.com/JLRoper/agent-worktree-gui/commit/4dceedda868bb6234c0896de3bcc0ffd16fe6032))
- test: a live gate for the chart's two edges, and the harness wiring main lacked ([`5c93123`](https://github.com/JLRoper/agent-worktree-gui/commit/5c93123bd6812ee15ea9169dac52b11766882351))
- test(board): stub the turnover chip in the counts strip's context ([`923e9ab`](https://github.com/JLRoper/agent-worktree-gui/commit/923e9abc3a2b9b862a6f5b3f556bc2758cdbb140))

### Other

- chore: 1.102.2 - the version this landing carries ([`15e1839`](https://github.com/JLRoper/agent-worktree-gui/commit/15e1839ffc9ef1d8c3c99c089b9fee278d56fc85))

## v1.102.1 — 2026-11-14 · 6 commits

[`98fefe5`](https://github.com/JLRoper/agent-worktree-gui/commit/98fefe5491c249159f7b71f8a9e9f606d77d32b5) · [compare v1.102.0...v1.102.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.102.0...v1.102.1)

### Docs & tests

- docs: render the changelog - 601 releases ([`abfdf71`](https://github.com/JLRoper/agent-worktree-gui/commit/abfdf712cc7f80e88337867ffed0fc07a569af6d))
- docs: the report says the last pass runs at 1440x900 ([`9e29f03`](https://github.com/JLRoper/agent-worktree-gui/commit/9e29f033957256709c7f5e89d40d23bae2d2eafe))
- docs: render the changelog from the reworded history - 601 releases ([`6661462`](https://github.com/JLRoper/agent-worktree-gui/commit/6661462d6df6c782bf399af820fdb575ebc84711))
- docs: render the changelog - 601 releases ([`05e2683`](https://github.com/JLRoper/agent-worktree-gui/commit/05e26837e73c523a3c2105be516148154e941b2b))
- docs: every figure in the card report says what it was taken in ([`4bc8662`](https://github.com/JLRoper/agent-worktree-gui/commit/4bc866247a87b9321b3d5007a49eef78976ca06d))

### Other

- chore: 1.102.1 - the version this landing carries ([`98fefe5`](https://github.com/JLRoper/agent-worktree-gui/commit/98fefe5491c249159f7b71f8a9e9f606d77d32b5))

## v1.102.0 — 2026-11-14 · 4 commits

[`7bb81b1`](https://github.com/JLRoper/agent-worktree-gui/commit/7bb81b13699cc7fe067e7ed4fd9d508f8cc47013) · [compare v1.101.0...v1.102.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.101.0...v1.102.0)

### Docs & tests

- docs: render the changelog - 600 releases ([`d738506`](https://github.com/JLRoper/agent-worktree-gui/commit/d7385067bf27776b0763773415940d752fd35ba5))

### Other

- console: say the audited counts the lists actually have ([`40425d4`](https://github.com/JLRoper/agent-worktree-gui/commit/40425d43a6b531846bf2f49c055932e86a832378))
- console: the whole command card is the fold handle ([`38d364e`](https://github.com/JLRoper/agent-worktree-gui/commit/38d364e6de757a6aae621ab8a059043397ee3dc0))
- chore: 1.102.0 - the version this landing carries ([`7bb81b1`](https://github.com/JLRoper/agent-worktree-gui/commit/7bb81b13699cc7fe067e7ed4fd9d508f8cc47013))

## v1.101.0 — 2026-11-14 · 6 commits

[`5df4740`](https://github.com/JLRoper/agent-worktree-gui/commit/5df4740edb9c1c45e35f19be5aa1e8772ad3a7fb) · [compare v1.100.3...v1.101.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.100.3...v1.101.0)

### Docs & tests

- docs: the report carries the suite totals and what they mean ([`3308098`](https://github.com/JLRoper/agent-worktree-gui/commit/3308098bce6231040f32ee869ab520419d3370c8))
- docs: record the choice this deep dive asked for - fix all eight ([`e19a5f6`](https://github.com/JLRoper/agent-worktree-gui/commit/e19a5f6db2b1fccd16ddb13e1909c3a8be74cdb7))
- docs: number the report's sections straight ([`91e90ee`](https://github.com/JLRoper/agent-worktree-gui/commit/91e90ee2eea7e1d340a144cba1cccb57da25029b))
- docs: render the changelog - 599 releases ([`85757a6`](https://github.com/JLRoper/agent-worktree-gui/commit/85757a69f967629de514315944567ef6d202e251))

### Other

- console: a row-spacing setting, and fonts that prove what they draw ([`5e000d8`](https://github.com/JLRoper/agent-worktree-gui/commit/5e000d802dbfba181ad0cc8637ebf89f6b2429b2))
- chore: 1.101.0 - the version this landing carries ([`5df4740`](https://github.com/JLRoper/agent-worktree-gui/commit/5df4740edb9c1c45e35f19be5aa1e8772ad3a7fb))

## v1.100.3 — 2026-11-14 · 5 commits

[`ca22ff3`](https://github.com/JLRoper/agent-worktree-gui/commit/ca22ff31dee04c91d6634e72884a5bed97c58340) · [compare v1.100.2...v1.100.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.100.2...v1.100.3)

### Docs & tests

- docs: the second leftover ref is deleted, and the report carries the list after it ([`78fed6b`](https://github.com/JLRoper/agent-worktree-gui/commit/78fed6bc69f23e1a2097535e66842d6d00d37fbd))
- docs: the report carries the suite totals and which failures predate the branch ([`5a6ffb4`](https://github.com/JLRoper/agent-worktree-gui/commit/5a6ffb4b90b90e1675b8b378b7e7e44fec214791))
- docs: render the changelog - 598 releases ([`18e3940`](https://github.com/JLRoper/agent-worktree-gui/commit/18e394096b06f35ea44bd26acd3467f53dbb5321))

### Other

- console: measure the stream path and name every cause of its lag ([`52aec41`](https://github.com/JLRoper/agent-worktree-gui/commit/52aec4125c3d0bea489211de9ee5f17f9f0ee306))
- chore: 1.100.3 - the version this landing carries ([`ca22ff3`](https://github.com/JLRoper/agent-worktree-gui/commit/ca22ff31dee04c91d6634e72884a5bed97c58340))

## v1.100.2 — 2026-11-14 · 4 commits

[`74b8d86`](https://github.com/JLRoper/agent-worktree-gui/commit/74b8d8604a52950cbacdf8367a227095012eef8a) · [compare v1.100.1...v1.100.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.100.1...v1.100.2)

### Added

- feat: a project's landing rules ride its workers' briefs and the assistant's text ([`177bb76`](https://github.com/JLRoper/agent-worktree-gui/commit/177bb766f2554d3fbb9b03dbe603b90c8bc5ab97))

### Docs & tests

- docs: the worktree sweep names every tree, and the leftovers report main never took ([`79a7be2`](https://github.com/JLRoper/agent-worktree-gui/commit/79a7be228753b25ff7818474172ebd00c853d239))
- docs: render the changelog - 597 releases ([`5cf42a2`](https://github.com/JLRoper/agent-worktree-gui/commit/5cf42a255ea946fdc88905c63f0fd9df83fcced4))
- docs: 1.100.2 - patch: seven leftover commits judged against main, both refs retired ([`74b8d86`](https://github.com/JLRoper/agent-worktree-gui/commit/74b8d8604a52950cbacdf8367a227095012eef8a))

## v1.100.1 — 2026-11-14 · 3 commits

[`0965c45`](https://github.com/JLRoper/agent-worktree-gui/commit/0965c45c75681e4ec566dcdcf9926eb9e6e00d22) · [compare v1.100.0...v1.100.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.100.0...v1.100.1)

### Docs & tests

- test: record the command card proof's verdict, and name its harness ([`4a8af4c`](https://github.com/JLRoper/agent-worktree-gui/commit/4a8af4c035fcf7516eb57e929289c097434abfe4))
- docs: render the changelog - 596 releases ([`ee91431`](https://github.com/JLRoper/agent-worktree-gui/commit/ee91431e61ccfdb307933995406b033bdca1c318))

### Other

- chore: 1.100.1 - the version this landing carries ([`0965c45`](https://github.com/JLRoper/agent-worktree-gui/commit/0965c45c75681e4ec566dcdcf9926eb9e6e00d22))

## v1.100.0 — 2026-11-14 · 3 commits

[`47b22f4`](https://github.com/JLRoper/agent-worktree-gui/commit/47b22f43f9c6e59863bd653d001d54caf15d51c7) · [compare v1.99.1...v1.100.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.99.1...v1.100.0)

### Docs & tests

- docs: render the changelog - 595 releases ([`445ece7`](https://github.com/JLRoper/agent-worktree-gui/commit/445ece75b2543ee240f08f0b824899c83ab50d42))

### Other

- console: mark a folded command card's last row, and make its spacing the reader's ([`101cf6a`](https://github.com/JLRoper/agent-worktree-gui/commit/101cf6aac7a15d1bb5fdcfd76015a0f2a6cd76f0))
- chore: 1.100.0 - the version this landing carries ([`47b22f4`](https://github.com/JLRoper/agent-worktree-gui/commit/47b22f43f9c6e59863bd653d001d54caf15d51c7))

## v1.99.1 — 2026-11-13 · 7 commits

[`2da362b`](https://github.com/JLRoper/agent-worktree-gui/commit/2da362b5d3bad46924ffffae30ba84d8c731abb0) · [compare v1.99.0...v1.99.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.99.0...v1.99.1)

### Fixed

- fix: a SPAWN card's bullet category is drawn bold, the item after it quiet ([`a67ee34`](https://github.com/JLRoper/agent-worktree-gui/commit/a67ee34a25f342acf7faa6066c518fa0e1430bcf))
- fix: await the sweep a verification harness just fired ([`2f165ac`](https://github.com/JLRoper/agent-worktree-gui/commit/2f165acfd775a2efcea5cebb627ee9f3ff0f87c1))

### Docs & tests

- docs: name the browser proof of a SPAWN's bullets in the card docs ([`2e37310`](https://github.com/JLRoper/agent-worktree-gui/commit/2e373106d282029b58fc6c2aa991eae4f7e9bd83))
- docs: the browser proof, re-measured on the version this landing carries ([`2cb1c49`](https://github.com/JLRoper/agent-worktree-gui/commit/2cb1c49a7f5aa9ffb4adae62dee119d86f6e0cde))
- docs: render the changelog - 594 releases ([`d45158c`](https://github.com/JLRoper/agent-worktree-gui/commit/d45158c69a6666e8957ce00fe03b9511e96e0171))
- docs: record what the abandoned async-pipeline delta still holds ([`00b399d`](https://github.com/JLRoper/agent-worktree-gui/commit/00b399de79a57a27141de43809bcefd518b379f4))

### Other

- chore: 1.99.1 - the version this landing carries ([`2da362b`](https://github.com/JLRoper/agent-worktree-gui/commit/2da362b5d3bad46924ffffae30ba84d8c731abb0))

## v1.99.0 — 2026-11-13 · 3 commits

[`2957223`](https://github.com/JLRoper/agent-worktree-gui/commit/29572232061f39b198ce7f35a00375a4bfbc866e) · [compare v1.98.1...v1.99.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.98.1...v1.99.0)

### Added

- feat: a SPAWN's TODOs are drawn as its own card's bullets ([`055b20d`](https://github.com/JLRoper/agent-worktree-gui/commit/055b20d75d9d3df4a95b4198a5f151bda9a8b018))

### Docs & tests

- docs: render the changelog - 593 releases ([`f5f08e2`](https://github.com/JLRoper/agent-worktree-gui/commit/f5f08e2c7e9a87b0dff57abd8a14af867f136ffb))

### Other

- chore: 1.99.0 - the version this landing carries ([`2957223`](https://github.com/JLRoper/agent-worktree-gui/commit/29572232061f39b198ce7f35a00375a4bfbc866e))

## v1.98.1 — 2026-11-13 · 3 commits

[`fb8ec3c`](https://github.com/JLRoper/agent-worktree-gui/commit/fb8ec3c61b2600506c444bbe11a75c6f0547eaae) · [compare v1.98.0...v1.98.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.98.0...v1.98.1)

### Fixed

- fix: keep the agent card's session scroller on the newest line ([`cd0e970`](https://github.com/JLRoper/agent-worktree-gui/commit/cd0e970cb71d1cf86ef8ab93624a06a4f54a9b4c))

### Docs & tests

- docs: render the changelog - 592 releases ([`bd5c109`](https://github.com/JLRoper/agent-worktree-gui/commit/bd5c109efd63ac4eb68d1f861d9adf193b9c7223))

### Other

- chore: 1.98.1 - the version this landing carries ([`fb8ec3c`](https://github.com/JLRoper/agent-worktree-gui/commit/fb8ec3c61b2600506c444bbe11a75c6f0547eaae))

## v1.98.0 — 2026-11-13 · 4 commits

[`b39f6dc`](https://github.com/JLRoper/agent-worktree-gui/commit/b39f6dc57d8944e9e7ba744a48574b93ae533372) · [compare v1.97.0...v1.98.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.97.0...v1.98.0)

### Added

- feat: brief every worker to clone and fetch over ssh ([`cad36ae`](https://github.com/JLRoper/agent-worktree-gui/commit/cad36aee9cd2b649b91b345262668a377b78feee))

### Docs & tests

- docs: render the changelog - 591 releases ([`fe3a367`](https://github.com/JLRoper/agent-worktree-gui/commit/fe3a367822a60bfe7af120d2b37d209b78cc6f6b))
- docs: record that project rules are a store with no injection into a brief ([`91f4273`](https://github.com/JLRoper/agent-worktree-gui/commit/91f4273ad37f1c97c62859bd939f33b98d73e0a5))

### Other

- chore: 1.98.0 - the version this landing carries ([`b39f6dc`](https://github.com/JLRoper/agent-worktree-gui/commit/b39f6dc57d8944e9e7ba744a48574b93ae533372))

## v1.97.0 — 2026-11-13 · 3 commits

[`8f16462`](https://github.com/JLRoper/agent-worktree-gui/commit/8f16462ca62de532b98e23ca27c8821023f95780) · [compare v1.96.2...v1.97.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.96.2...v1.97.0)

### Added

- feat: draw every assistant command line as a card, in every pane ([`3ba2e46`](https://github.com/JLRoper/agent-worktree-gui/commit/3ba2e46c5cd9c00529b9402489b0d8bdb8c81f07))

### Docs & tests

- docs: render the changelog - 590 releases ([`528d709`](https://github.com/JLRoper/agent-worktree-gui/commit/528d70951988e63ecbc95de17c78156e3f0cc5f1))

### Other

- chore: 1.97.0 - the version this landing carries ([`8f16462`](https://github.com/JLRoper/agent-worktree-gui/commit/8f16462ca62de532b98e23ca27c8821023f95780))

## v1.96.2 — 2026-11-13 · 3 commits

[`b237101`](https://github.com/JLRoper/agent-worktree-gui/commit/b23710138b51ad5a880c1539b0a708feb632e33f) · [compare v1.96.1...v1.96.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.96.1...v1.96.2)

### Fixed

- fix: yield to the loop while a pass boards a project's trees ([`88e7a59`](https://github.com/JLRoper/agent-worktree-gui/commit/88e7a5997b2d9192a2bebedf06721b626ba74372))

### Docs & tests

- docs: render the changelog - 589 releases ([`497c17c`](https://github.com/JLRoper/agent-worktree-gui/commit/497c17c8ff68d933fdfd954823e3dbb290c630dc))

### Other

- chore: 1.96.2 - the version this landing carries ([`b237101`](https://github.com/JLRoper/agent-worktree-gui/commit/b23710138b51ad5a880c1539b0a708feb632e33f))

## v1.96.1 — 2026-11-13 · 3 commits

[`38f6003`](https://github.com/JLRoper/agent-worktree-gui/commit/38f6003931fb568d76f513ae7dc56f88ebc4d345) · [compare v1.96.0...v1.96.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.96.0...v1.96.1)

### Fixed

- fix: read a project's two local branch answers in the worker pool, not on the loop ([`f11cb44`](https://github.com/JLRoper/agent-worktree-gui/commit/f11cb4455b2315c8232f0288a160f023d95279c4))

### Docs & tests

- docs: render the changelog - 588 releases ([`8e2d1ab`](https://github.com/JLRoper/agent-worktree-gui/commit/8e2d1ab55e9d7d59bec284d332eb5a2de6ed87ef))

### Other

- chore: 1.96.1 - the version this landing carries ([`38f6003`](https://github.com/JLRoper/agent-worktree-gui/commit/38f6003931fb568d76f513ae7dc56f88ebc4d345))

## v1.96.0 — 2026-11-13 · 5 commits

[`fd0395d`](https://github.com/JLRoper/agent-worktree-gui/commit/fd0395d165d1405ef30b1aa85168b4f717169e06) · [compare v1.95.0...v1.96.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.95.0...v1.96.0)

### Added

- feat(clarify): an answered card continues the asking thread ([`ff499e1`](https://github.com/JLRoper/agent-worktree-gui/commit/ff499e11f229bd8e524fbc2f44ac8ad6b1aa0c1e))

### Fixed

- fix(verify): the reuse round trip takes its scratch root from the environment ([`4249f09`](https://github.com/JLRoper/agent-worktree-gui/commit/4249f09f2dee57f86410e7cfc5b35211890b8b4f))

### Docs & tests

- docs: render the changelog - 587 releases ([`f025fa2`](https://github.com/JLRoper/agent-worktree-gui/commit/f025fa2cba369d1339af0ea36c40fbe7f1dc807e))
- test(clarify): drop an unused stub helper from the reuse test ([`229cedf`](https://github.com/JLRoper/agent-worktree-gui/commit/229cedff2b600f716db506e5e95cba2f585c35d0))

### Other

- chore: 1.96.0 - the version this landing carries ([`fd0395d`](https://github.com/JLRoper/agent-worktree-gui/commit/fd0395d165d1405ef30b1aa85168b4f717169e06))

## v1.95.0 — 2026-11-13 · 3 commits

[`5a7d69d`](https://github.com/JLRoper/agent-worktree-gui/commit/5a7d69dabbdd6368dab016f12e14fddb363de9f1) · [compare v1.94.1...v1.95.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.94.1...v1.95.0)

### Added

- feat: the assistant's command lines are drawn as the tool card ([`477c5ba`](https://github.com/JLRoper/agent-worktree-gui/commit/477c5ba92ce6c93c779aef90044502b4ae6be363))

### Docs & tests

- docs: render the changelog - 586 releases ([`e064775`](https://github.com/JLRoper/agent-worktree-gui/commit/e0647757957cd44c2229ff35391b6d3fd4939c45))

### Other

- chore: 1.95.0 - the version this landing carries ([`5a7d69d`](https://github.com/JLRoper/agent-worktree-gui/commit/5a7d69dabbdd6368dab016f12e14fddb363de9f1))

## v1.94.1 — 2026-11-13 · 9 commits

[`9dbd6de`](https://github.com/JLRoper/agent-worktree-gui/commit/9dbd6de21aa3029fbad10ce1c6d3cc7451827ed8) · [compare v1.94.0...v1.94.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.94.0...v1.94.1)

### Fixed

- fix: the jitter tool names no absolute path ([`7dd49af`](https://github.com/JLRoper/agent-worktree-gui/commit/7dd49afdef23153db83244ae6100097140575090))
- fix: the session console's corner is a grip this page drives, not the browser's resizer ([`8c4977b`](https://github.com/JLRoper/agent-worktree-gui/commit/8c4977bfd9528082514bd2caa86e36fc12f0e64a))

### Docs & tests

- docs: the remainder report records the suite comparison ([`7a1c73e`](https://github.com/JLRoper/agent-worktree-gui/commit/7a1c73e40f6d2f98dfa5447dbee6c20e4a258247))
- docs: the remainder report carries the final commit list ([`6fb1cc7`](https://github.com/JLRoper/agent-worktree-gui/commit/6fb1cc7f08ee03d720def6df437bb3049f3719ad))
- docs: the remainder report corrects the patch-apply count ([`49eec3a`](https://github.com/JLRoper/agent-worktree-gui/commit/49eec3ac98e084c00baa5350be1505a15dc7b14d))
- docs: every row of the remainder report carries a superseding line ([`51ed0a0`](https://github.com/JLRoper/agent-worktree-gui/commit/51ed0a03bca6a945abe835f9d030a0bda37e9a91))
- docs: the worktree table names a superseding line on every row ([`e1f8edb`](https://github.com/JLRoper/agent-worktree-gui/commit/e1f8edb8b8b176d171ff0516c15e582161e1424a))
- docs: render the changelog - 585 releases ([`1f1c104`](https://github.com/JLRoper/agent-worktree-gui/commit/1f1c1047b1abf37049241fefca01c25772c1b5d4))

### Other

- chore: 1.94.1 - the version this landing carries ([`9dbd6de`](https://github.com/JLRoper/agent-worktree-gui/commit/9dbd6de21aa3029fbad10ce1c6d3cc7451827ed8))

## v1.94.0 — 2026-11-13 · 5 commits

[`670463d`](https://github.com/JLRoper/agent-worktree-gui/commit/670463df3c66c8f832d698dd5df352df4766cb81) · [compare v1.93.0...v1.94.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.93.0...v1.94.0)

### Docs & tests

- docs: the marching tail's numbers, from the run on the rebased tree ([`cba2b03`](https://github.com/JLRoper/agent-worktree-gui/commit/cba2b035ec3f71293fe3acb02516186d32dc0045))
- docs: render the changelog - 584 releases ([`2de5c77`](https://github.com/JLRoper/agent-worktree-gui/commit/2de5c77825d6a16135a1fb4b117dbe46fcd6ddff))
- docs: the remainder report - 167 branches and 33 worktrees judged by content ([`59635bf`](https://github.com/JLRoper/agent-worktree-gui/commit/59635bfd0570d017b88832f021a00d2ec0bc4f46))

### Other

- Count the console's row churn per second while a stream is flowing ([`d5c7fe2`](https://github.com/JLRoper/agent-worktree-gui/commit/d5c7fe24050921c345ebf93e03231192088a6b15))
- chore: 1.94.0 - the version this landing carries ([`670463d`](https://github.com/JLRoper/agent-worktree-gui/commit/670463df3c66c8f832d698dd5df352df4766cb81))

## v1.93.0 — 2026-11-13 · 3 commits

[`e2de800`](https://github.com/JLRoper/agent-worktree-gui/commit/e2de80001aeb513a54bb81007575a821aac22760) · [compare v1.92.4...v1.93.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.92.4...v1.93.0)

### Added

- feat: a marching tail under a live console, outside the ordered stream ([`3fd9947`](https://github.com/JLRoper/agent-worktree-gui/commit/3fd99474e1aaea358ddaf4a5ea9f62a375dcb071))

### Other

- Record the ledger report on the base the three tests finally ran on ([`c35528a`](https://github.com/JLRoper/agent-worktree-gui/commit/c35528ac70bd084669e1c88acc25c32370f8a78a))
- chore: 1.93.0 - the version this landing carries ([`e2de800`](https://github.com/JLRoper/agent-worktree-gui/commit/e2de80001aeb513a54bb81007575a821aac22760))

## v1.92.4 — 2026-11-13 · 3 commits

[`8fdbf46`](https://github.com/JLRoper/agent-worktree-gui/commit/8fdbf4631294b543bcf2fecfded5b364fd461e8b) · [compare v1.92.3...v1.92.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.92.3...v1.92.4)

### Docs & tests

- docs: render the changelog - 582 releases ([`4190663`](https://github.com/JLRoper/agent-worktree-gui/commit/4190663dad9999b8f02e51f7027435d8008a7781))

### Other

- Pin the three pipeline-ledger defects that main already closes ([`cecd114`](https://github.com/JLRoper/agent-worktree-gui/commit/cecd1142c4feac495fd6c126d8e8f2a51b407a4d))
- chore: 1.92.4 - the version this landing carries ([`8fdbf46`](https://github.com/JLRoper/agent-worktree-gui/commit/8fdbf4631294b543bcf2fecfded5b364fd461e8b))

## v1.92.3 — 2026-11-13 · 3 commits

[`c31bcf6`](https://github.com/JLRoper/agent-worktree-gui/commit/c31bcf687e44a86d6fe68180a1ddc73fd6fdd2fc) · [compare v1.92.1...v1.92.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.92.1...v1.92.3)

### Fixed

- fix: warm the boot pass's remote answers beside the mapping, and count every phase ([`ed60ed6`](https://github.com/JLRoper/agent-worktree-gui/commit/ed60ed66142454ecd8a5535dd4efe9318820ff4f))

### Docs & tests

- docs: render the changelog - 581 releases ([`484fe48`](https://github.com/JLRoper/agent-worktree-gui/commit/484fe48c698c09615b570a810644c3bdd7cbc75a))

### Other

- chore: 1.92.3 - the version this landing carries ([`c31bcf6`](https://github.com/JLRoper/agent-worktree-gui/commit/c31bcf687e44a86d6fe68180a1ddc73fd6fdd2fc))

## v1.92.1 — 2026-11-13 · 3 commits

[`2896b94`](https://github.com/JLRoper/agent-worktree-gui/commit/2896b94b2a0ec51990ee9f5aac152fd5b673e556) · [compare v1.92.0...v1.92.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.92.0...v1.92.1)

### Added

- feat: report the boot pass's weight, phase by phase ([`ad3f0cf`](https://github.com/JLRoper/agent-worktree-gui/commit/ad3f0cfb8befb1c39b1a6e2dbab8c08d1ab85469))

### Docs & tests

- docs: render the changelog - 580 releases ([`a4bd60e`](https://github.com/JLRoper/agent-worktree-gui/commit/a4bd60e12928735c1a04b77f8e0b049b9823a408))

### Other

- chore: 1.92.1 - the version this landing carries ([`2896b94`](https://github.com/JLRoper/agent-worktree-gui/commit/2896b94b2a0ec51990ee9f5aac152fd5b673e556))

## v1.92.0 — 2026-11-12 · 3 commits

[`7d1f398`](https://github.com/JLRoper/agent-worktree-gui/commit/7d1f39880fc4a10c750416592c1c372a4160b2a7) · [compare v1.91.3...v1.92.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.91.3...v1.92.0)

### Fixed

- fix: one ordered stream behind the console's three roads ([`e25dbf1`](https://github.com/JLRoper/agent-worktree-gui/commit/e25dbf1ea00e64b84e51bd4bfe475f87ecc9dd37))

### Docs & tests

- docs: render the changelog - 579 releases ([`4ad9cfd`](https://github.com/JLRoper/agent-worktree-gui/commit/4ad9cfda91f293b18ec36bae9a1b7e9b0ae6a6a2))

### Other

- chore: 1.92.0 - the version this landing carries ([`7d1f398`](https://github.com/JLRoper/agent-worktree-gui/commit/7d1f39880fc4a10c750416592c1c372a4160b2a7))

## v1.91.3 — 2026-11-12 · 1 commit

[`088a4ed`](https://github.com/JLRoper/agent-worktree-gui/commit/088a4ede310e5763d120d2f69247ea83eced2351) · [compare v1.91.2...v1.91.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.91.2...v1.91.3)

### Fixed

- fix: draw every block of a console line that carries several ([`088a4ed`](https://github.com/JLRoper/agent-worktree-gui/commit/088a4ede310e5763d120d2f69247ea83eced2351))

## v1.91.2 — 2026-11-12 · 3 commits

[`89a1ad3`](https://github.com/JLRoper/agent-worktree-gui/commit/89a1ad34ab045cfdf3e47e05b535a67bced81b81) · [compare v1.91.1...v1.91.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.91.1...v1.91.2)

### Docs & tests

- docs: render the changelog - 577 releases ([`993bd42`](https://github.com/JLRoper/agent-worktree-gui/commit/993bd42f2bf807e0b319ab48b2733648280d07a1))

### Other

- Draw the whole record when the pacer stops answering for a line ([`85acc74`](https://github.com/JLRoper/agent-worktree-gui/commit/85acc74ec7c5ad4bde9d607c5949805bb196e553))
- chore: 1.91.2 - the version this landing carries ([`89a1ad3`](https://github.com/JLRoper/agent-worktree-gui/commit/89a1ad34ab045cfdf3e47e05b535a67bced81b81))

## v1.91.1 — 2026-11-12 · 4 commits

[`24d2771`](https://github.com/JLRoper/agent-worktree-gui/commit/24d277118ae2bcfeff7db733563314fe7b0da496) · [compare v1.91.0...v1.91.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.91.0...v1.91.1)

### Fixed

- fix: stop the store poll from re-typing live reasoning from word 0 ([`478fb6d`](https://github.com/JLRoper/agent-worktree-gui/commit/478fb6d954609ac0fbc257eb902b1dc50f3f863b))

### Docs & tests

- docs: name the repo relatively in the audit, allowlist the merged session record ([`5a9057b`](https://github.com/JLRoper/agent-worktree-gui/commit/5a9057b6a4a60de485a0756ca04d7649d22fdb9c))
- docs: render the changelog - 576 releases ([`fa165bf`](https://github.com/JLRoper/agent-worktree-gui/commit/fa165bf8a969bbac9108e6f500d0659d1d330a47))

### Other

- chore: 1.91.1 - the version this landing carries ([`24d2771`](https://github.com/JLRoper/agent-worktree-gui/commit/24d277118ae2bcfeff7db733563314fe7b0da496))

## v1.91.0 — 2026-11-12 · 13 commits

[`db2ca55`](https://github.com/JLRoper/agent-worktree-gui/commit/db2ca55847a2447231e08d6d1ddd532ae77420b7) · [compare v1.90.0...v1.91.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.90.0...v1.91.0)

### Added

- feat: focus mode draws every project holding a live row expanded, its rows minimized ([`9be7cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/9be7cb591d8681723f678b5f49a607b41df45486))

### Fixed

- fix: name the fence on the card, cancel the backlog before a reset resolves, and read the stop's 409 ([`bdf198b`](https://github.com/JLRoper/agent-worktree-gui/commit/bdf198b67bef3f9b8f05abcff269b88523296438))

### Docs & tests

- docs: judge the gui-improve recommendations against main ([`12307d9`](https://github.com/JLRoper/agent-worktree-gui/commit/12307d9c92971502f569e8f6bf9a83031aff431a))
- docs: review the #272 email-multi resume transcript ([`e670a95`](https://github.com/JLRoper/agent-worktree-gui/commit/e670a95be21551b61db4f3d54547f9b56db5c463))
- docs: render the changelog - 573 releases ([`5b773c4`](https://github.com/JLRoper/agent-worktree-gui/commit/5b773c49cff1a5ec5cb1593bc48d284fa37dff1b))
- docs: audit all 48 worktrees against origin/main 5b773c49 ([`0b66265`](https://github.com/JLRoper/agent-worktree-gui/commit/0b6626531a51fc9bfe1e5fe4a3b37161760d35f1))
- docs: record the phase 2 sweep - 22 dropped, 26 kept, 8 keepers merged ([`a7e5789`](https://github.com/JLRoper/agent-worktree-gui/commit/a7e57899cca4083322cf59444a98803111f0517b))

### Other

- author: manuscript visit 1 - the author-review-revise round and the field that proves each claim ([`9fd2e0f`](https://github.com/JLRoper/agent-worktree-gui/commit/9fd2e0f5dd99d241a404f26c818518f1487ba43d))
- review: reject visit 1 - six notes on the record's proof ([`785aa4c`](https://github.com/JLRoper/agent-worktree-gui/commit/785aa4cb110f23a5587705e8f2a551684a19ac81))
- author: manuscript visit 2 - the six rejection notes answered ([`f5f9f87`](https://github.com/JLRoper/agent-worktree-gui/commit/f5f9f87490bd430ce07d96987d94d40c6997b214))
- review: accept visit 2 - six notes answered, no note open ([`ae3d444`](https://github.com/JLRoper/agent-worktree-gui/commit/ae3d444e68ba03190f3ec91fbe0dfe10b82c9091))
- revise: revision visit 1 - the six accepted notes carried, with the diff ([`c064429`](https://github.com/JLRoper/agent-worktree-gui/commit/c0644290ed665abdf1b194084294187b88419833))
- chore: 1.91.0 - the version this landing carries ([`db2ca55`](https://github.com/JLRoper/agent-worktree-gui/commit/db2ca55847a2447231e08d6d1ddd532ae77420b7))

## v1.90.0 — 2026-11-12 · 5 commits

[`4ae20ab`](https://github.com/JLRoper/agent-worktree-gui/commit/4ae20ab2fd844dd9758b19375f3e46f11a3d7a02) · [compare v1.89.5...v1.90.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.5...v1.90.0)

### Added

- feat: highlighting part of a name or a branch copies the whole value ([`6097d25`](https://github.com/JLRoper/agent-worktree-gui/commit/6097d25aa810dcbd62c1e6bd9a65d72f436a4b09))

### Docs & tests

- docs: render the changelog - 572 releases ([`d33a6ef`](https://github.com/JLRoper/agent-worktree-gui/commit/d33a6ef5250553e31fc0f13fa5d4d6ce91781388))
- docs: the version section names main's 1.89.5 drift instead of a stale pair ([`0212719`](https://github.com/JLRoper/agent-worktree-gui/commit/0212719c701b274bdc35835e4a63a255e2632856))
- docs: the report names the PR landing shape and the 1.90.0 bump it carries ([`7d1749d`](https://github.com/JLRoper/agent-worktree-gui/commit/7d1749dcf77abcfca453dff6dde97742867415d6))

### Other

- chore: 1.90.0 - the version this landing carries ([`4ae20ab`](https://github.com/JLRoper/agent-worktree-gui/commit/4ae20ab2fd844dd9758b19375f3e46f11a3d7a02))

## v1.89.5 — 2026-11-12 · 4 commits

[`6d8296b`](https://github.com/JLRoper/agent-worktree-gui/commit/6d8296b75d0c9eb3f2952c3c1c30ddb036720dc9) · [compare v1.89.4...v1.89.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.4...v1.89.5)

### Fixed

- fix: stream reasoning.delta into the thinking pane and show a live thinking placeholder ([`33ad603`](https://github.com/JLRoper/agent-worktree-gui/commit/33ad603ff2d67b8911c13d20e4f8671830f7f61c))

### Docs & tests

- docs: render the changelog - 571 releases ([`96c78eb`](https://github.com/JLRoper/agent-worktree-gui/commit/96c78eb27eef0f8c3f05e8d0bfe061dbeac0c52f))
- docs: the search report names the numbers its two runs printed ([`7f89524`](https://github.com/JLRoper/agent-worktree-gui/commit/7f895244891f6a422c374caed74331592e28b7c2))

### Other

- chore: 1.89.5 - the version this landing carries ([`6d8296b`](https://github.com/JLRoper/agent-worktree-gui/commit/6d8296b75d0c9eb3f2952c3c1c30ddb036720dc9))

## v1.89.4 — 2026-11-12 · 5 commits

[`663a9f6`](https://github.com/JLRoper/agent-worktree-gui/commit/663a9f609a97da871aabaf8b815567d95e88b15a) · [compare v1.89.3...v1.89.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.3...v1.89.4)

### Added

- feat: the assistant's title row carries a search over every turn the store kept ([`2f7d371`](https://github.com/JLRoper/agent-worktree-gui/commit/2f7d3711d60fb5dba04c6191df77fb795677466d))

### Fixed

- fix: one browser window per file, and a brief that says where a page goes ([`2ac4401`](https://github.com/JLRoper/agent-worktree-gui/commit/2ac4401dd3383564abf8f71bc71f941930ec399e))

### Docs & tests

- docs: the one-window-per-file report, with the dedupe key, the focus decision and the test counts ([`8a3aa84`](https://github.com/JLRoper/agent-worktree-gui/commit/8a3aa849261fc046d9a8ffe20abe8e65b29c66c3))
- docs: render the changelog - 570 releases ([`2c8d914`](https://github.com/JLRoper/agent-worktree-gui/commit/2c8d914e4a569af46e74bf41cf0fd8feb6c62cb3))

### Other

- chore: 1.89.4 - the version this landing carries ([`663a9f6`](https://github.com/JLRoper/agent-worktree-gui/commit/663a9f609a97da871aabaf8b815567d95e88b15a))

## v1.89.3 — 2026-11-12 · 2 commits

[`00fef71`](https://github.com/JLRoper/agent-worktree-gui/commit/00fef71a2435971b07cb7ba28893c3521805b1b7) · [compare v1.89.2...v1.89.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.2...v1.89.3)

### Docs & tests

- docs: render the changelog - 569 releases ([`79c33db`](https://github.com/JLRoper/agent-worktree-gui/commit/79c33db47ddcc6a9fa3acccfdab1eac7736435d1))

### Other

- chore: 1.89.3 - the version this landing carries ([`00fef71`](https://github.com/JLRoper/agent-worktree-gui/commit/00fef71a2435971b07cb7ba28893c3521805b1b7))

## v1.89.2 — 2026-11-12 · 4 commits

[`3680533`](https://github.com/JLRoper/agent-worktree-gui/commit/3680533c96d078cff9031be20ef317445ae39687) · [compare v1.89.1...v1.89.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.1...v1.89.2)

### Fixed

- fix: hand a corner drag's room to the float's open console, not to its content height ([`0b19e30`](https://github.com/JLRoper/agent-worktree-gui/commit/0b19e30ad7dba73264d39cd2468e37569f901d23))

### Docs & tests

- docs: render the changelog - 568 releases ([`501e678`](https://github.com/JLRoper/agent-worktree-gui/commit/501e678baf669863ef03c0e1917f8c5d0f63d73c))
- test: read the console per step, and prove a corner drag hands it the room both ways ([`62606be`](https://github.com/JLRoper/agent-worktree-gui/commit/62606be88fb77955b397a7e52d41e1683f193cdd))

### Other

- chore: 1.89.2 - the version this landing carries ([`3680533`](https://github.com/JLRoper/agent-worktree-gui/commit/3680533c96d078cff9031be20ef317445ae39687))

## v1.89.1 — 2026-11-12 · 6 commits

[`3ffc205`](https://github.com/JLRoper/agent-worktree-gui/commit/3ffc205b6dc478df153e3018f15e57780983d1e3) · [compare v1.89.0...v1.89.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.89.0...v1.89.1)

### Fixed

- fix: retry a row whose boot scan the queue refused, once its backoff expires ([`978c055`](https://github.com/JLRoper/agent-worktree-gui/commit/978c055738943bac7debf432d0da33d872651817))

### Docs & tests

- test: stand the child-cut fixture on a turnover branch, the shape the kind rule files ([`13ae872`](https://github.com/JLRoper/agent-worktree-gui/commit/13ae87292f3c41f0e9036c34983379356331235a))
- docs: render the changelog - 567 releases ([`a459f45`](https://github.com/JLRoper/agent-worktree-gui/commit/a459f458b6a05ae963f1627558dcf45cc8ebddd1))
- test: prove a refused boot scan is retried on its backoff, not parked for a cadence ([`43547fd`](https://github.com/JLRoper/agent-worktree-gui/commit/43547fd1da1bc70eb996b5cdc3d863d4bbf79f2a))

### Other

- chore: name trees relatively in the kind rule's examples and round 70's records ([`5b43279`](https://github.com/JLRoper/agent-worktree-gui/commit/5b43279fed633e6a00f8ced2675b520804156bc5))
- chore: 1.89.1 - the version this landing carries ([`3ffc205`](https://github.com/JLRoper/agent-worktree-gui/commit/3ffc205b6dc478df153e3018f15e57780983d1e3))

## v1.89.0 — 2026-11-12 · 8 commits

[`a2b46d8`](https://github.com/JLRoper/agent-worktree-gui/commit/a2b46d86a221395c18f15d211de76efa60a5944e) · [compare v1.88.0...v1.89.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.88.0...v1.89.0)

### Added

- feat: record a tree's kind at the cut and refuse a local-only push ([`24bde59`](https://github.com/JLRoper/agent-worktree-gui/commit/24bde59b28fe0c5cba8bd47db921944c53a09ffc))

### Docs & tests

- docs: render the changelog - 566 releases ([`abb9b08`](https://github.com/JLRoper/agent-worktree-gui/commit/abb9b0820b52b4700b819ee3e8878f98532c9d7b))
- docs: the ping-pong draft states the round's contract and misreads the cap ([`afb320a`](https://github.com/JLRoper/agent-worktree-gui/commit/afb320a6e13d0074eef76ae6cb0c78a9656dccfd))
- docs: the critique opens one note on the cap and refuses the draft ([`cd9faf1`](https://github.com/JLRoper/agent-worktree-gui/commit/cd9faf16a4e97d2f89945854ace4732ec445320a))
- docs: the ping-pong draft is rewritten against the critique's cap note ([`c8f9d09`](https://github.com/JLRoper/agent-worktree-gui/commit/c8f9d096e4bd22597bb94d68df5f872d9f2a4b40))
- docs: the closing critique accepts the draft with no note open ([`ef6c248`](https://github.com/JLRoper/agent-worktree-gui/commit/ef6c2484db632654ed9d79693f56d530f8cf654a))
- docs: the ping-pong round 70 walk, its gate reads and its assembly ([`dcd6787`](https://github.com/JLRoper/agent-worktree-gui/commit/dcd6787e9885747fa90494411d9ad610b310acee))

### Other

- chore: 1.89.0 - the version this landing carries ([`a2b46d8`](https://github.com/JLRoper/agent-worktree-gui/commit/a2b46d86a221395c18f15d211de76efa60a5944e))

## v1.88.0 — 2026-11-12 · 3 commits

[`dcb1929`](https://github.com/JLRoper/agent-worktree-gui/commit/dcb192938c605e613572f960c8a220a918c9c43c) · [compare v1.87.0...v1.88.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.87.0...v1.88.0)

### Added

- feat: the docked assistant rail opens to half the window, and the board keeps its floor ([`e02d5cf`](https://github.com/JLRoper/agent-worktree-gui/commit/e02d5cffe720d389a82c4c9d36bd0587553676ec))

### Docs & tests

- docs: render the changelog - 565 releases ([`c09048c`](https://github.com/JLRoper/agent-worktree-gui/commit/c09048c5ac7c5ca1fbe29b314d55d573cc960c44))

### Other

- chore: 1.88.0 - the version this landing carries ([`dcb1929`](https://github.com/JLRoper/agent-worktree-gui/commit/dcb192938c605e613572f960c8a220a918c9c43c))

## v1.87.0 — 2026-11-12 · 2 commits

[`0ca33bb`](https://github.com/JLRoper/agent-worktree-gui/commit/0ca33bbb9fd33a214139273ccd710d53ab4a6167) · [compare v1.86.0...v1.87.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.86.0...v1.87.0)

### Fixed

- fix: render the docked console as markdown and give it colour and margin ([`0ca33bb`](https://github.com/JLRoper/agent-worktree-gui/commit/0ca33bbb9fd33a214139273ccd710d53ab4a6167))

### Docs & tests

- docs: render the changelog - 564 releases ([`92bccdc`](https://github.com/JLRoper/agent-worktree-gui/commit/92bccdcd6cf18847709d4aadca5e054f87345a04))

## v1.86.0 — 2026-11-12 · 3 commits

[`17e7c57`](https://github.com/JLRoper/agent-worktree-gui/commit/17e7c571ef6e2b6b1a026ccc39566b9c5f34e970) · [compare v1.85.5...v1.86.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.85.5...v1.86.0)

### Fixed

- fix: a release measures the base the tree was cut from, not origin/main ([`4cefdeb`](https://github.com/JLRoper/agent-worktree-gui/commit/4cefdeb325785bbc2ba6bd25bc4068e3e5087c95))

### Docs & tests

- docs: render the changelog - 563 releases ([`0fc03b2`](https://github.com/JLRoper/agent-worktree-gui/commit/0fc03b28fd9128a9125eaf78143a0eb055ff8de2))

### Other

- chore: 1.86.0 - the version this landing carries ([`17e7c57`](https://github.com/JLRoper/agent-worktree-gui/commit/17e7c571ef6e2b6b1a026ccc39566b9c5f34e970))

## v1.85.5 — 2026-11-12 · 3 commits

[`7ef6747`](https://github.com/JLRoper/agent-worktree-gui/commit/7ef6747693169c75f57e6aeda84c535cc8985905) · [compare v1.85.4...v1.85.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.85.4...v1.85.5)

### Fixed

- fix: push reasoning to the thinking pane and cut the poll/resync delays ([`9d5a857`](https://github.com/JLRoper/agent-worktree-gui/commit/9d5a857f3a23867ed08b1b3440c3542ee9e6a36b))

### Docs & tests

- docs: render the changelog - 562 releases ([`a5e4a1a`](https://github.com/JLRoper/agent-worktree-gui/commit/a5e4a1a93b9068c646849b4e79af1f5efccf3a08))

### Other

- chore: 1.85.5 - the version this landing carries ([`7ef6747`](https://github.com/JLRoper/agent-worktree-gui/commit/7ef6747693169c75f57e6aeda84c535cc8985905))

## v1.85.4 — 2026-11-12 · 3 commits

[`83f7494`](https://github.com/JLRoper/agent-worktree-gui/commit/83f74942381a08371bb3a5392f40ff13dc6bf77d) · [compare v1.85.3...v1.85.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.85.3...v1.85.4)

### Added

- feat: mark the turnover branch on its row, beside the lock ([`f700dc3`](https://github.com/JLRoper/agent-worktree-gui/commit/f700dc3c89f02b51b38a2075ce6d1cb3d9b937ab))

### Docs & tests

- docs: render the changelog - 561 releases ([`737426d`](https://github.com/JLRoper/agent-worktree-gui/commit/737426d50a762d1e2a9b6a045e65f8eda97573fa))

### Other

- chore: 1.85.4 - the version this landing carries ([`83f7494`](https://github.com/JLRoper/agent-worktree-gui/commit/83f74942381a08371bb3a5392f40ff13dc6bf77d))

## v1.85.3 — 2026-11-12 · 3 commits

[`857b054`](https://github.com/JLRoper/agent-worktree-gui/commit/857b05460c41fd2f36b54413848212d2958fcd49) · [compare v1.85.1...v1.85.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.85.1...v1.85.3)

### Fixed

- fix: stagger the remote reads so a full pass cannot hold the event loop ([`10b52b3`](https://github.com/JLRoper/agent-worktree-gui/commit/10b52b3636257626875b1f587f9ef8412d73c651))

### Docs & tests

- docs: render the changelog - 560 releases ([`471ce9c`](https://github.com/JLRoper/agent-worktree-gui/commit/471ce9cbacd45af74bca63bd2c27b3bfdcafc86d))

### Other

- chore: 1.85.3 - the version this landing carries ([`857b054`](https://github.com/JLRoper/agent-worktree-gui/commit/857b05460c41fd2f36b54413848212d2958fcd49))

## v1.85.1 — 2026-11-12 · 3 commits

[`9134599`](https://github.com/JLRoper/agent-worktree-gui/commit/913459931c05b15a5a65f9e332b9a9a5e466b467) · [compare v1.85.0...v1.85.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.85.0...v1.85.1)

### Fixed

- fix: wire the composer history gate to npm run verify:composer-history ([`f5933f0`](https://github.com/JLRoper/agent-worktree-gui/commit/f5933f03bc4f9b9abdc17782b514aaba2ab433ac))

### Docs & tests

- docs: render the changelog - 559 releases ([`5e02ba6`](https://github.com/JLRoper/agent-worktree-gui/commit/5e02ba68149e297f4fa3f307b8434887ba10dae4))

### Other

- chore: 1.85.1 - the version this landing carries ([`9134599`](https://github.com/JLRoper/agent-worktree-gui/commit/913459931c05b15a5a65f9e332b9a9a5e466b467))

## v1.85.0 — 2026-11-12 · 3 commits

[`300d688`](https://github.com/JLRoper/agent-worktree-gui/commit/300d6886d46263c10a5721de453a04cc523f818a) · [compare v1.84.7...v1.85.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.7...v1.85.0)

### Fixed

- fix: keep each composer's Up/Down history inside its own session ([`77b150a`](https://github.com/JLRoper/agent-worktree-gui/commit/77b150a33e332a2610215e6b7639260dd0758aa2))

### Docs & tests

- docs: render the changelog - 558 releases ([`098dc41`](https://github.com/JLRoper/agent-worktree-gui/commit/098dc4188bc33ec0cab2204718a5ff718d750831))

### Other

- chore: 1.85.0 - the version this landing carries ([`300d688`](https://github.com/JLRoper/agent-worktree-gui/commit/300d6886d46263c10a5721de453a04cc523f818a))

## v1.84.7 — 2026-11-12 · 3 commits

[`7b92f73`](https://github.com/JLRoper/agent-worktree-gui/commit/7b92f7323a6a6d2f88aacba4fefd2d91d6036af7) · [compare v1.84.6...v1.84.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.6...v1.84.7)

### Fixed

- fix: Ctrl+Z undoes a short paste too, as the text it landed as ([`9a45ff6`](https://github.com/JLRoper/agent-worktree-gui/commit/9a45ff6866caac9c0638c1cf8a51a02d79c864ab))

### Docs & tests

- docs: render the changelog - 557 releases ([`058c204`](https://github.com/JLRoper/agent-worktree-gui/commit/058c2042c6ec6941ee009ee9f6a245ff65c87ea4))

### Other

- chore: 1.84.7 - the version this landing carries ([`7b92f73`](https://github.com/JLRoper/agent-worktree-gui/commit/7b92f7323a6a6d2f88aacba4fefd2d91d6036af7))

## v1.84.6 — 2026-11-12 · 6 commits

[`2f289cd`](https://github.com/JLRoper/agent-worktree-gui/commit/2f289cda3378b12d80e32319ca2e1d45f8f6824f) · [compare v1.84.4...v1.84.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.4...v1.84.6)

### Fixed

- fix: yield job re-renders while the reader is typing ([`de693a9`](https://github.com/JLRoper/agent-worktree-gui/commit/de693a9745b2861e70273c07c7f92a53dc23436f))

### Docs & tests

- docs: the report names the version this PR carries ([`f7ac9f5`](https://github.com/JLRoper/agent-worktree-gui/commit/f7ac9f593176f680642610d5f28390cb56c8ac0c))
- docs: the report's base line names today's origin/main ([`be73aa5`](https://github.com/JLRoper/agent-worktree-gui/commit/be73aa58bfb5ab137ab9562d6f4e7eba8c18a227))
- docs: render the changelog - 556 releases ([`7531bf9`](https://github.com/JLRoper/agent-worktree-gui/commit/7531bf905b579e05125332b5acf29fbf3cd93e9e))

### Other

- chore: the report's scratch paths are a record, not a folder to open ([`cdc148f`](https://github.com/JLRoper/agent-worktree-gui/commit/cdc148fa26a73206fc51970f179b696b04effc47))
- chore: 1.84.6 - the version this landing carries ([`2f289cd`](https://github.com/JLRoper/agent-worktree-gui/commit/2f289cda3378b12d80e32319ca2e1d45f8f6824f))

## v1.84.4 — 2026-11-12 · 7 commits

[`971ff1b`](https://github.com/JLRoper/agent-worktree-gui/commit/971ff1b0110a8d23bf0cd6e6c527844726a8b287) · [compare v1.84.3...v1.84.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.3...v1.84.4)

### Docs & tests

- docs: render the changelog - 555 releases ([`0befad1`](https://github.com/JLRoper/agent-worktree-gui/commit/0befad136c4d04d6774d9fe63541c4beb175e199))
- test: the turnover brief fixture names a folder, not a path on one machine ([`10a7f95`](https://github.com/JLRoper/agent-worktree-gui/commit/10a7f95313598dc346f8f910e12d813797bafa0d))
- docs: the local turnover base, proved on a scratch repo and quoted in full ([`8fd003c`](https://github.com/JLRoper/agent-worktree-gui/commit/8fd003c713a01b7c8fe8869cc59f30acb3be8bf3))

### Other

- Make the turnover branch a first-class parent ([`1aaa1b5`](https://github.com/JLRoper/agent-worktree-gui/commit/1aaa1b585ee5a6ff8b3e57a28b6dc77e71df5f59))
- spawn: cut a tree from a named parent with `SPAWN FROM <ref> <project>` ([`7f3f291`](https://github.com/JLRoper/agent-worktree-gui/commit/7f3f29144dcbda845d8a96f359102e79fdbefcac))
- spawn: cut from a local turnover branch, and ask when none qualifies ([`5a934c2`](https://github.com/JLRoper/agent-worktree-gui/commit/5a934c2f9a381d7a8a7d0260d87e1ad02219853d))
- chore: 1.84.4 - the version this landing carries ([`971ff1b`](https://github.com/JLRoper/agent-worktree-gui/commit/971ff1b0110a8d23bf0cd6e6c527844726a8b287))

## v1.84.3 — 2026-11-12 · 3 commits

[`3b4dc4b`](https://github.com/JLRoper/agent-worktree-gui/commit/3b4dc4bfd85396fd0209c2aa3207bf2b21835fd7) · [compare v1.84.2...v1.84.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.2...v1.84.3)

### Fixed

- fix: back off deferred scan rows instead of retrying every tick ([`ac9ce1a`](https://github.com/JLRoper/agent-worktree-gui/commit/ac9ce1abdfe40ebc3e63793bce1cf4023fc3d034))

### Docs & tests

- docs: render the changelog - 554 releases ([`f1d4b2e`](https://github.com/JLRoper/agent-worktree-gui/commit/f1d4b2e4256787b8964aa91f15b91e9ab569ec95))

### Other

- chore: 1.84.3 - the version this landing carries ([`3b4dc4b`](https://github.com/JLRoper/agent-worktree-gui/commit/3b4dc4bfd85396fd0209c2aa3207bf2b21835fd7))

## v1.84.2 — 2026-11-12 · 3 commits

[`abfba6b`](https://github.com/JLRoper/agent-worktree-gui/commit/abfba6b178d74ea79fc9b3a0ee9c4cd95d8f6950) · [compare v1.84.1...v1.84.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.1...v1.84.2)

### Performance

- perf: bound the scan queue, time its phases, and cache snapshots ([`6f84f73`](https://github.com/JLRoper/agent-worktree-gui/commit/6f84f734dc50cafc70e1caf2369bf846c2d04a08))

### Docs & tests

- docs: render the changelog - 553 releases ([`68d1529`](https://github.com/JLRoper/agent-worktree-gui/commit/68d15290e74d6e5f22c02294947d0cd04db9982e))

### Other

- chore: 1.84.2 - the version this landing carries ([`abfba6b`](https://github.com/JLRoper/agent-worktree-gui/commit/abfba6b178d74ea79fc9b3a0ee9c4cd95d8f6950))

## v1.84.1 — 2026-11-12 · 4 commits

[`62c8b43`](https://github.com/JLRoper/agent-worktree-gui/commit/62c8b43427e8a00bc5ba8bc6986725ea32db094f) · [compare v1.84.0...v1.84.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.84.0...v1.84.1)

### Fixed

- fix: a truncated worktree name and branch copy whole ([`ce0f9bd`](https://github.com/JLRoper/agent-worktree-gui/commit/ce0f9bdaaffa6bc6de3a7ad4581421d98b46cef1))

### Docs & tests

- docs: render the changelog - 552 releases ([`dffe392`](https://github.com/JLRoper/agent-worktree-gui/commit/dffe392209d560c8ef268287a1729bb383ded7b9))
- docs: the truncated name and branch copy whole - the red first, the bounds, the three captures ([`7118551`](https://github.com/JLRoper/agent-worktree-gui/commit/7118551345488c49102fd4c76cfd0ef81a63c33c))

### Other

- chore: 1.84.1 - the version this landing carries ([`62c8b43`](https://github.com/JLRoper/agent-worktree-gui/commit/62c8b43427e8a00bc5ba8bc6986725ea32db094f))

## v1.84.0 — 2026-11-11 · 1 commit

[`112537f`](https://github.com/JLRoper/agent-worktree-gui/commit/112537fcf010e90196a0c586a95964f4401e3105) · [compare v1.83.0...v1.84.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.83.0...v1.84.0)

### Added

- feat: Ctrl+Z takes a pasted chip back, and Ctrl+Shift+Z puts it back ([`112537f`](https://github.com/JLRoper/agent-worktree-gui/commit/112537fcf010e90196a0c586a95964f4401e3105))

## v1.83.0 — 2026-11-11 · 1 commit

[`39852c7`](https://github.com/JLRoper/agent-worktree-gui/commit/39852c7ed576aa451a834fe2ea84faa5cb245039) · [compare v1.82.4...v1.83.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.82.4...v1.83.0)

### Added

- feat: teach the terminal-call rules and record each call's duration (#710) ([`39852c7`](https://github.com/JLRoper/agent-worktree-gui/commit/39852c7ed576aa451a834fe2ea84faa5cb245039))

## v1.82.4 — 2026-11-11 · 3 commits

[`e5b4dbd`](https://github.com/JLRoper/agent-worktree-gui/commit/e5b4dbd60de8e29fe20bc779aa7e0cd6b2d7d596) · [compare v1.82.3...v1.82.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.82.3...v1.82.4)

### Docs & tests

- docs: render the changelog - 549 releases ([`ccb100c`](https://github.com/JLRoper/agent-worktree-gui/commit/ccb100cca4b81593161157d777c02bfd5574ceb0))
- docs: the 152.2 s terminal call was a sleep-poll on a running Jenkins build ([`c0188eb`](https://github.com/JLRoper/agent-worktree-gui/commit/c0188ebb7b0fbb83d87c68e911edf8f38803c0b4))

### Other

- The closed reply card is the press, not the held reply (#709) ([`e5b4dbd`](https://github.com/JLRoper/agent-worktree-gui/commit/e5b4dbd60de8e29fe20bc779aa7e0cd6b2d7d596))

## v1.82.3 — 2026-11-11 · 3 commits

[`473cf63`](https://github.com/JLRoper/agent-worktree-gui/commit/473cf63dc24c72e8fa2c3aa058d4030e824d560b) · [compare v1.82.2...v1.82.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.82.2...v1.82.3)

### Fixed

- fix: a group's parent row sits in an ungrouped sibling's column, one step per level below it ([`b1e4f25`](https://github.com/JLRoper/agent-worktree-gui/commit/b1e4f25e007143e82e607df48c63ff76b5cc6025))

### Other

- Record the relative-link landing: reproduction, the ledger, the live click ([`7fea087`](https://github.com/JLRoper/agent-worktree-gui/commit/7fea087f169ad9e14e1d5330b398a16c13546553))
- chore: 1.82.3 - the version this landing carries ([`473cf63`](https://github.com/JLRoper/agent-worktree-gui/commit/473cf63dc24c72e8fa2c3aa058d4030e824d560b))

## v1.82.2 — 2026-11-11 · 3 commits

[`8729111`](https://github.com/JLRoper/agent-worktree-gui/commit/87291111c8681382818b066fd2c8cc99693e519e) · [compare v1.82.1...v1.82.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.82.1...v1.82.2)

### Docs & tests

- docs: render the changelog - 547 releases ([`ce87716`](https://github.com/JLRoper/agent-worktree-gui/commit/ce87716a843d1eb12441c6433cdef9c79cb178e8))

### Other

- Record the full-suite result beside the queue reply write-up ([`1e16b48`](https://github.com/JLRoper/agent-worktree-gui/commit/1e16b48cf56a25a054f8b5ba9277d680ae072c82))
- Resolve a clarify card's relative file link against the asking turn's tree ([`8729111`](https://github.com/JLRoper/agent-worktree-gui/commit/87291111c8681382818b066fd2c8cc99693e519e))

## v1.82.1 — 2026-11-11 · 4 commits

[`3a0b8bf`](https://github.com/JLRoper/agent-worktree-gui/commit/3a0b8bff2237a33e5723b448c8b9e5ae1f0af5e4) · [compare v1.82.0...v1.82.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.82.0...v1.82.1)

### Docs & tests

- docs: render the changelog - 546 releases ([`71c2d16`](https://github.com/JLRoper/agent-worktree-gui/commit/71c2d169cebe8350c59387ec35ac506dcbfda193))

### Other

- chore: take the machine's paths out of the lines the gate refused ([`2961561`](https://github.com/JLRoper/agent-worktree-gui/commit/2961561030167bc4db46f1654bd8b8dcf99e4c04))
- Close the Queue reply card after one press so the same text cannot be held twice ([`401c429`](https://github.com/JLRoper/agent-worktree-gui/commit/401c429ba1bd02c795423a043b6dbd8dc259b62c))
- chore: 1.82.1 - the version this landing carries ([`3a0b8bf`](https://github.com/JLRoper/agent-worktree-gui/commit/3a0b8bff2237a33e5723b448c8b9e5ae1f0af5e4))

## v1.82.0 — 2026-11-11 · 6 commits

[`a4f6494`](https://github.com/JLRoper/agent-worktree-gui/commit/a4f6494efbe5c6bc1cb9a6cc4aba6331a840bdeb) · [compare v1.81.9...v1.82.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.9...v1.82.0)

### Added

- feat(clarify): give a question links, and link the paths in its text ([`f462437`](https://github.com/JLRoper/agent-worktree-gui/commit/f4624377c2020240aba545368b48198078cf8878))

### Fixed

- fix(clarify): keep the caret and the selection across a card repaint ([`6d79eb6`](https://github.com/JLRoper/agent-worktree-gui/commit/6d79eb6c3c6a2a0315be010bbc649f3f334d3c52))

### Docs & tests

- docs: render the changelog - 545 releases ([`3147dcc`](https://github.com/JLRoper/agent-worktree-gui/commit/3147dcc29917f763ab260fcd84e304f5b5498fe5))
- docs: the two clarify-card changes, with the captures ([`295df2d`](https://github.com/JLRoper/agent-worktree-gui/commit/295df2de5f4f6957dcf307c2188c51f6e2895ee1))

### Other

- Record the fixture paths main already carries so a landing can pass the gate ([`6f60217`](https://github.com/JLRoper/agent-worktree-gui/commit/6f60217115a3425442b241747686df4f77d6f1cb))
- chore: 1.82.0 - the version this landing carries ([`a4f6494`](https://github.com/JLRoper/agent-worktree-gui/commit/a4f6494efbe5c6bc1cb9a6cc4aba6331a840bdeb))

## v1.81.9 — 2026-11-11 · 3 commits

[`f075ed7`](https://github.com/JLRoper/agent-worktree-gui/commit/f075ed742400996d3f9cb40f579348f1aeee3651) · [compare v1.81.8...v1.81.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.8...v1.81.9)

### Docs & tests

- docs: render changelog for 1.81.8 ([`a8c88bf`](https://github.com/JLRoper/agent-worktree-gui/commit/a8c88bfb7b441e8ee9bd64ccaf8552025d0eab46))

### Other

- Open a delivered local file in the registered browser, not explorer.exe ([`9af7302`](https://github.com/JLRoper/agent-worktree-gui/commit/9af7302be6ad727f973c598ce596319ad5906080))
- chore: 1.81.9 - the version this landing carries ([`f075ed7`](https://github.com/JLRoper/agent-worktree-gui/commit/f075ed742400996d3f9cb40f579348f1aeee3651))

## v1.81.8 — 2026-11-11 · 11 commits

[`eb98c11`](https://github.com/JLRoper/agent-worktree-gui/commit/eb98c1158bad5ab9659f98b12eea86810f0fd0b7) · [compare v1.81.7...v1.81.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.7...v1.81.8)

### Performance

- perf: record slow synchronous panel phases ([`6884ad9`](https://github.com/JLRoper/agent-worktree-gui/commit/6884ad9b84c3ef16519280022f6f373392a4e233))
- perf: move tier filesystem scans into bounded workers ([`35eac1b`](https://github.com/JLRoper/agent-worktree-gui/commit/35eac1b91a7d3331e59dc90f20f06298e8a997dc))
- perf: reduce duplicate SSE resyncs while retaining recovery ([`a75f51a`](https://github.com/JLRoper/agent-worktree-gui/commit/a75f51ad8a4b1ce3e94c8b3e4682813cb01d888d))
- perf: stream snapshot compression off the event loop ([`5f08a46`](https://github.com/JLRoper/agent-worktree-gui/commit/5f08a46d2970bf24a97d57b870ced8fba51ac07a))
- perf: identify slow synchronous watcher setup ([`7a9984a`](https://github.com/JLRoper/agent-worktree-gui/commit/7a9984ae99b739e5b527cd6816df0a3b6f649e5a))
- perf: add bounded worker reads for pipeline pins ([`5fdfafa`](https://github.com/JLRoper/agent-worktree-gui/commit/5fdfafa5030bcf2714a3adf0529da2bbeca86433))
- perf: measure snapshot encoding time ([`e13c4d8`](https://github.com/JLRoper/agent-worktree-gui/commit/e13c4d8b9c37bd197a66feb0848427f548c0f0c5))
- perf: offload pipeline Git and cache row queue names ([`38e7a6f`](https://github.com/JLRoper/agent-worktree-gui/commit/38e7a6f8cc420b53f7b7bd189c031e8fb607f740))

### Docs & tests

- docs: 1.81.7 - patch: the worktree board swept, 27 landed trees and 37 stale directories removed ([`91a52c1`](https://github.com/JLRoper/agent-worktree-gui/commit/91a52c1b5eea2973a48757281e27b597df790346))
- docs: distinguish slow phases from overlapping activity ([`6030613`](https://github.com/JLRoper/agent-worktree-gui/commit/603061371f331190ffe012cef76594d4c91cbb72))

### Other

- chore: 1.81.8 - the version this landing carries ([`eb98c11`](https://github.com/JLRoper/agent-worktree-gui/commit/eb98c1158bad5ab9659f98b12eea86810f0fd0b7))

## v1.81.7 — 2026-11-11 · 3 commits

[`15c864f`](https://github.com/JLRoper/agent-worktree-gui/commit/15c864f3a051c3641bc54457e4eec84d4a278cb8) · [compare v1.81.6...v1.81.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.6...v1.81.7)

### Docs & tests

- docs: render the changelog - 542 releases ([`8dcacee`](https://github.com/JLRoper/agent-worktree-gui/commit/8dcacee61465f1703d122d0e6161c8639741f389))

### Other

- chore: allow the activity worker's drive-letter fixtures ([`53ad7dc`](https://github.com/JLRoper/agent-worktree-gui/commit/53ad7dc2aeb9f8db88386273c3ba0c1e15b4d102))
- chore: 1.81.7 - the version this landing carries ([`15c864f`](https://github.com/JLRoper/agent-worktree-gui/commit/15c864f3a051c3641bc54457e4eec84d4a278cb8))

## v1.81.6 — 2026-11-11 · 3 commits

[`e6ea467`](https://github.com/JLRoper/agent-worktree-gui/commit/e6ea4678b10bb1a984777d5586bb8da90119503d) · [compare v1.81.5...v1.81.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.5...v1.81.6)

### Fixed

- fix: word-delete in the composer with Ctrl+Backspace and Ctrl+Delete ([`43f4579`](https://github.com/JLRoper/agent-worktree-gui/commit/43f457908cce93e5fedd439045b271dd6ec833c7))

### Docs & tests

- docs: render the changelog - 541 releases ([`953bfb8`](https://github.com/JLRoper/agent-worktree-gui/commit/953bfb88513e1f4be7f29b836c7b08de61f6eeb4))

### Other

- chore: 1.81.6 - the version this landing carries ([`e6ea467`](https://github.com/JLRoper/agent-worktree-gui/commit/e6ea4678b10bb1a984777d5586bb8da90119503d))

## v1.81.5 — 2026-11-11 · 5 commits

[`82c2b63`](https://github.com/JLRoper/agent-worktree-gui/commit/82c2b6396722ff0253d9c1573e469a29bbd0d326) · [compare v1.81.4...v1.81.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.4...v1.81.5)

### Fixed

- fix: prevent session stalls and rotate panel logs ([`bd69176`](https://github.com/JLRoper/agent-worktree-gui/commit/bd69176c4c5232dc843a2577a95fc0deffe21d91))

### Docs & tests

- docs: record the walk cleanup - six backups, four trees removed, one delete refused ([`a869d71`](https://github.com/JLRoper/agent-worktree-gui/commit/a869d7113b55e9fac35a0237d273ba04ad29cc1d))
- docs: the cleanup record names the push's fast-forward, not a future one ([`d8d915e`](https://github.com/JLRoper/agent-worktree-gui/commit/d8d915ebd4cf768e6f0c58e67108a372836f69e0))
- docs: render the changelog - 540 releases ([`6cd9e47`](https://github.com/JLRoper/agent-worktree-gui/commit/6cd9e471398fadcc8be50e31f1877fa052ab02cc))

### Other

- chore: 1.81.5 - the version this landing carries ([`82c2b63`](https://github.com/JLRoper/agent-worktree-gui/commit/82c2b6396722ff0253d9c1573e469a29bbd0d326))

## v1.81.4 — 2026-11-10 · 4 commits

[`3aca61d`](https://github.com/JLRoper/agent-worktree-gui/commit/3aca61d0e47fd0f504a07121c1f1372cac1ae9d3) · [compare v1.81.3...v1.81.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.3...v1.81.4)

### Docs & tests

- docs: name lib/project.js for prFor in the round record ([`58e1b5a`](https://github.com/JLRoper/agent-worktree-gui/commit/58e1b5a63c8bc394fc6871385d78e14383f97ee6))
- docs: say what the record can prove about the deleted source branch ([`ae05489`](https://github.com/JLRoper/agent-worktree-gui/commit/ae05489a3a1247607720dc0c7d3624ce10facfe7))
- docs: render the changelog - 539 releases ([`8c2ae26`](https://github.com/JLRoper/agent-worktree-gui/commit/8c2ae2673d6d2494e8179f24d673c000277577d1))

### Other

- chore: 1.81.4 - the version this landing carries ([`3aca61d`](https://github.com/JLRoper/agent-worktree-gui/commit/3aca61d0e47fd0f504a07121c1f1372cac1ae9d3))

## v1.81.3 — 2026-11-10 · 3 commits

[`b139af6`](https://github.com/JLRoper/agent-worktree-gui/commit/b139af60f87b24d661ab2ac6114e703bdca794f3) · [compare v1.81.2...v1.81.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.2...v1.81.3)

### Docs & tests

- docs: render the changelog - 538 releases ([`9bb1e19`](https://github.com/JLRoper/agent-worktree-gui/commit/9bb1e196e45d7620cefa79109be664d04f1b1c04))
- docs: record the rung 4 live walk resumed - the decline stop on PR 12 and the two defects it exposed ([`1cd1d1b`](https://github.com/JLRoper/agent-worktree-gui/commit/1cd1d1b55910efebc0179e120de271331fcd429f))

### Other

- chore: 1.81.3 - the version this landing carries ([`b139af6`](https://github.com/JLRoper/agent-worktree-gui/commit/b139af60f87b24d661ab2ac6114e703bdca794f3))

## v1.81.2 — 2026-11-10 · 5 commits

[`3e1a7e2`](https://github.com/JLRoper/agent-worktree-gui/commit/3e1a7e2de101bd1dc655c9f92bdda071c25b79ac) · [compare v1.81.1...v1.81.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.1...v1.81.2)

### Fixed

- fix: a drawn fork is walked, and a refused input settles refused ([`3eefa8e`](https://github.com/JLRoper/agent-worktree-gui/commit/3eefa8e3ca5ce178fb7fa374443a2d326f56b9a2))

### Docs & tests

- docs: render the changelog - 537 releases ([`f871e84`](https://github.com/JLRoper/agent-worktree-gui/commit/f871e84e780c7d986e633a24660b14e0d1e3f8fc))
- docs: measure the run table on this tree and on the merged round ([`b4bf2d4`](https://github.com/JLRoper/agent-worktree-gui/commit/b4bf2d4e15c6c646f7876a37a7209247bf0aa7e1))

### Other

- chore: allow the focus-mode fixture's checkout paths ([`2932544`](https://github.com/JLRoper/agent-worktree-gui/commit/2932544e923a8f5e994328b3acea51e2f2b4d566))
- chore: 1.81.2 - the version this landing carries ([`3e1a7e2`](https://github.com/JLRoper/agent-worktree-gui/commit/3e1a7e2de101bd1dc655c9f92bdda071c25b79ac))

## v1.81.1 — 2026-11-10 · 5 commits

[`9f2714a`](https://github.com/JLRoper/agent-worktree-gui/commit/9f2714ac5dfe7f97abc9e29012002ace82c96df2) · [compare v1.81.0...v1.81.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.81.0...v1.81.1)

### Docs & tests

- test: a browser verifier that drives focus mode on a live board ([`811ab42`](https://github.com/JLRoper/agent-worktree-gui/commit/811ab423eab9e4eff67f642ab657eda3736e414e))
- docs: render the changelog - 536 releases ([`72196b9`](https://github.com/JLRoper/agent-worktree-gui/commit/72196b99f5f9d6e09d3f189537886db5b7f11072))

### Other

- chore: npm run verify:focus-mode ([`0041a8f`](https://github.com/JLRoper/agent-worktree-gui/commit/0041a8f76bad42ef7edaa36c778e94cea48b6cca))
- Keep a project's checkout row when a live run works in it ([`c630f83`](https://github.com/JLRoper/agent-worktree-gui/commit/c630f83ea42f960fbcf891b4e6f0a6725a4bdfbc))
- chore: 1.81.1 - the version this landing carries ([`9f2714a`](https://github.com/JLRoper/agent-worktree-gui/commit/9f2714ac5dfe7f97abc9e29012002ace82c96df2))

## v1.81.0 — 2026-11-10 · 5 commits

[`6a7f770`](https://github.com/JLRoper/agent-worktree-gui/commit/6a7f7700f1d723a09c5178748d3e134ad9042117) · [compare v1.80.14...v1.81.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.14...v1.81.0)

### Added

- feat: a double-click on the header bar narrows the board to live trees ([`633a5d9`](https://github.com/JLRoper/agent-worktree-gui/commit/633a5d96dfd9ad7e5452602d9a132648c18e32d1))

### Docs & tests

- test: the ledger probe drives row 79's two trees and its invented start ([`eb4cc93`](https://github.com/JLRoper/agent-worktree-gui/commit/eb4cc9377a10c016143268969f586ec376c4a030))
- docs: render the changelog - 535 releases ([`471dac3`](https://github.com/JLRoper/agent-worktree-gui/commit/471dac3a7d8b4c2bd256c69188b8b9368cfdb605))
- test: pin the project fold and the model-pick double-click ([`2889375`](https://github.com/JLRoper/agent-worktree-gui/commit/2889375b1c4378428d2c9b19a7d6a4ac93c2eb41))

### Other

- chore: 1.81.0 - the version this landing carries ([`6a7f770`](https://github.com/JLRoper/agent-worktree-gui/commit/6a7f7700f1d723a09c5178748d3e134ad9042117))

## v1.80.14 — 2026-11-10 · 4 commits

[`d2c2f6c`](https://github.com/JLRoper/agent-worktree-gui/commit/d2c2f6c8defd5d03acfc600b04b2542baf18309b) · [compare v1.80.13...v1.80.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.13...v1.80.14)

### Fixed

- fix: a stage run's id names its tree, and a settle never invents the start ([`cf19e74`](https://github.com/JLRoper/agent-worktree-gui/commit/cf19e74e2d6279884fab50c4cf9621c988b81499))
- fix: a parked row's prose is the caller's to correct, and its hold survives ([`ca23c16`](https://github.com/JLRoper/agent-worktree-gui/commit/ca23c16544acf1b6cbf66b2d0a123e4014c33cbb))

### Docs & tests

- docs: render the changelog - 534 releases ([`75699aa`](https://github.com/JLRoper/agent-worktree-gui/commit/75699aa3cf3456f1af28005b889598980895741f))

### Other

- chore: 1.80.14 - the version this landing carries ([`d2c2f6c`](https://github.com/JLRoper/agent-worktree-gui/commit/d2c2f6c8defd5d03acfc600b04b2542baf18309b))

## v1.80.13 — 2026-11-10 · 3 commits

[`1c79011`](https://github.com/JLRoper/agent-worktree-gui/commit/1c790113f1721eae22fbcf0acadfd5b449b7b5bb) · [compare v1.80.12...v1.80.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.12...v1.80.13)

### Fixed

- fix: end the pipeline walk when the pull request reads DECLINED ([`8d429e0`](https://github.com/JLRoper/agent-worktree-gui/commit/8d429e06812decbc1b560ec4df87378f8af3fe4a))

### Docs & tests

- docs: render the changelog - 533 releases ([`e458cc4`](https://github.com/JLRoper/agent-worktree-gui/commit/e458cc440f57e25ba982123f2086276762f0daf8))

### Other

- chore: 1.80.13 - the version this landing carries ([`1c79011`](https://github.com/JLRoper/agent-worktree-gui/commit/1c790113f1721eae22fbcf0acadfd5b449b7b5bb))

## v1.80.12 — 2026-11-10 · 7 commits

[`ea6dbe1`](https://github.com/JLRoper/agent-worktree-gui/commit/ea6dbe12fc7920f34255e26d6cd54cb3801987c6) · [compare v1.80.11...v1.80.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.11...v1.80.12)

### Fixed

- fix: read Bitbucket's epoch-ms stamps and nested reviewers in a live wait ([`595e491`](https://github.com/JLRoper/agent-worktree-gui/commit/595e4911612074d78892b5467cf88a974e03364c))
- fix: a round groups its trees from its own record, not a scan ([`d635378`](https://github.com/JLRoper/agent-worktree-gui/commit/d635378a9e2fa718cb0036383d270ce930fa4f94))
- fix: a pr-kind stage under a round acts on the assembled branch ([`d113b3b`](https://github.com/JLRoper/agent-worktree-gui/commit/d113b3bf4a8cd6d88b2470ee0039b87cc879b542))
- fix: a git.sefl.com port is part of the host, and a cached record gets its URL ([`3d51ade`](https://github.com/JLRoper/agent-worktree-gui/commit/3d51ade0062c00ee7d978704e1715dfd9aadcbc1))

### Docs & tests

- docs: rung 7 one-stage round ([`5794ecb`](https://github.com/JLRoper/agent-worktree-gui/commit/5794ecb536e526cc860a3a65b40f3388ad04fd5c))
- docs: recover rung 1's gate test and prove it already landed ([`e709b42`](https://github.com/JLRoper/agent-worktree-gui/commit/e709b42a6d26a328596488cac01f41a2724d50d7))

### Other

- chore: 1.80.12 - the version this landing carries ([`ea6dbe1`](https://github.com/JLRoper/agent-worktree-gui/commit/ea6dbe12fc7920f34255e26d6cd54cb3801987c6))

## v1.80.11 — 2026-11-10 · 2 commits

[`1c5c53c`](https://github.com/JLRoper/agent-worktree-gui/commit/1c5c53c7089e186943ad45822cfea36705e7b86b) · [compare v1.80.10...v1.80.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.10...v1.80.11)

### Docs & tests

- docs: the DMR-39015 standalone login review - two verdicts and 20 ranked findings ([`46eeeb7`](https://github.com/JLRoper/agent-worktree-gui/commit/46eeeb7d9c6fff34bf5d0c1c042e1ebb277992b2))

### Other

- chore: 1.80.11 - the version this landing carries ([`1c5c53c`](https://github.com/JLRoper/agent-worktree-gui/commit/1c5c53c7089e186943ad45822cfea36705e7b86b))

## v1.80.10 — 2026-11-09 · 12 commits

[`0ca789b`](https://github.com/JLRoper/agent-worktree-gui/commit/0ca789b0fbca27bf58184f64758e24526e06f18a) · [compare v1.80.9...v1.80.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.9...v1.80.10)

### Fixed

- fix: the gate's allowlist records the rung 7 probe's five paths ([`b934e4e`](https://github.com/JLRoper/agent-worktree-gui/commit/b934e4ef687b9d424fa2ebecc48000c8e1130763))
- fix: a landing ladder filed with a work branch runs there, not in a cut round ([`062dbb2`](https://github.com/JLRoper/agent-worktree-gui/commit/062dbb27b1dd54b8095dad27f60e4a4ddad29334))

### Docs & tests

- docs: record the ladder's push stage ([`c0777e8`](https://github.com/JLRoper/agent-worktree-gui/commit/c0777e898619f8194995c00beefc9c0a4d058555))
- docs: record the ladder's pr stage ([`2fceb7e`](https://github.com/JLRoper/agent-worktree-gui/commit/2fceb7e0d5032e1e2c44ff7939d3ad4c0a4d8a4c))
- docs: render the changelog - 530 releases ([`00d9410`](https://github.com/JLRoper/agent-worktree-gui/commit/00d94108c43cb4a0e923f0d45bb9ee03bf027719))
- docs: probe evidence for rung 7 - the round row, its stage indent, and the fields behind them ([`f64a4f7`](https://github.com/JLRoper/agent-worktree-gui/commit/f64a4f7c7872744efa5819121fb4205cae0a5f02))
- docs: conclude round 7 - the indent is row.parent joined by branch, not the round record ([`e7f51f5`](https://github.com/JLRoper/agent-worktree-gui/commit/e7f51f57c1759f268a20701a1c77bb7351e5eace))
- test: an approval gates approve only at the PR's current head ([`6c619dc`](https://github.com/JLRoper/agent-worktree-gui/commit/6c619dcda8756555fd63150e136608192a366ed0))
- docs: record the ladder's merge stage ([`d1aec82`](https://github.com/JLRoper/agent-worktree-gui/commit/d1aec8220930ea5e93237985b5df48ebd29e3d24))
- docs: record the ladder's main stage - the merge is on main ([`7fdc96a`](https://github.com/JLRoper/agent-worktree-gui/commit/7fdc96acb90faf27ee0856968e9cda7d47af0dbe))
- docs: the rung 2 report - the GitHub ladder walked as one queue row ([`3c09eb1`](https://github.com/JLRoper/agent-worktree-gui/commit/3c09eb12629ee9936396a40d5fcb614b44785021))

### Other

- chore: 1.80.10 - the version this landing carries ([`0ca789b`](https://github.com/JLRoper/agent-worktree-gui/commit/0ca789b0fbca27bf58184f64758e24526e06f18a))

## v1.80.9 — 2026-11-09 · 3 commits

[`780df95`](https://github.com/JLRoper/agent-worktree-gui/commit/780df95854783d7e6efd2b2245b1525cc8876ac4) · [compare v1.80.8...v1.80.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.8...v1.80.9)

### Docs & tests

- docs: render the changelog - 529 releases ([`23fbe19`](https://github.com/JLRoper/agent-worktree-gui/commit/23fbe1974b89420c3357add805760673b2754959))
- docs: the GitHub ladder has no loop to cross - all five handoffs are sequence ([`76df744`](https://github.com/JLRoper/agent-worktree-gui/commit/76df7441386bb45843967865cbb719eab2de5b08))

### Other

- chore: 1.80.9 - the version this landing carries ([`780df95`](https://github.com/JLRoper/agent-worktree-gui/commit/780df95854783d7e6efd2b2245b1525cc8876ac4))

## v1.80.8 — 2026-11-09 · 3 commits

[`7bbe787`](https://github.com/JLRoper/agent-worktree-gui/commit/7bbe78769268d95e97115281c7c5dcc7ed448715) · [compare v1.80.7...v1.80.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.7...v1.80.8)

### Docs & tests

- docs: render the changelog - 528 releases ([`33d9f8d`](https://github.com/JLRoper/agent-worktree-gui/commit/33d9f8d9d9b21c9b3183ba57775907defe012f8a))
- docs: state what the ladder proved and order its next eight tests ([`5c786f2`](https://github.com/JLRoper/agent-worktree-gui/commit/5c786f2fb7348bba58460c2c199ad67f5dc22f6d))
- test: the GitHub gate walks as a barrier and a router, not a pause ([`7bbe787`](https://github.com/JLRoper/agent-worktree-gui/commit/7bbe78769268d95e97115281c7c5dcc7ed448715))

## v1.80.7 — 2026-11-09 · 2 commits

[`858ebf3`](https://github.com/JLRoper/agent-worktree-gui/commit/858ebf3797ad7b1148cf0255051d9665965d455f) · [compare v1.80.6...v1.80.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.6...v1.80.7)

### Fixed

- fix: register a review wait for a live PDL row ([`858ebf3`](https://github.com/JLRoper/agent-worktree-gui/commit/858ebf3797ad7b1148cf0255051d9665965d455f))

### Docs & tests

- docs: render the changelog - 527 releases ([`fe2d4fd`](https://github.com/JLRoper/agent-worktree-gui/commit/fe2d4fd10f84ceb23d486ac13da0cdee5f280816))

## v1.80.6 — 2026-11-09 · 3 commits

[`fe7b0e9`](https://github.com/JLRoper/agent-worktree-gui/commit/fe7b0e9e2d171a3687ecaff1128f5760e9f160ba) · [compare v1.80.5...v1.80.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.5...v1.80.6)

### Other

- round A: the parent-tree note ([`d9e96db`](https://github.com/JLRoper/agent-worktree-gui/commit/d9e96db7e25ed31b9dcbe7da974362dfab7aa036))
- Record a round's parent tree beside main, not under it ([`718e633`](https://github.com/JLRoper/agent-worktree-gui/commit/718e63374b4ac4c08de371ec4a89cc22714a6015))
- chore: 1.80.6 - the version this landing carries ([`fe7b0e9`](https://github.com/JLRoper/agent-worktree-gui/commit/fe7b0e9e2d171a3687ecaff1128f5760e9f160ba))

## v1.80.5 — 2026-11-09 · 6 commits

[`f063ef8`](https://github.com/JLRoper/agent-worktree-gui/commit/f063ef82f74ef9f187545bccdc4dff1b5dcf7590) · [compare v1.80.4...v1.80.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.4...v1.80.5)

### Docs & tests

- docs: render the changelog - 525 releases ([`a868b9d`](https://github.com/JLRoper/agent-worktree-gui/commit/a868b9d4f868a7a61a87f2fd589e8bdb31a0bf2d))
- test: the GitHub ladder has no loop to cross - every handoff is a sequence ([`a541265`](https://github.com/JLRoper/agent-worktree-gui/commit/a541265732e420b5fc4c01cf311e051b3e7cdb20))
- docs: record the ladder's push stage ([`3edc1bf`](https://github.com/JLRoper/agent-worktree-gui/commit/3edc1bf51988e8d9c576955f877db223cf397064))
- docs: record the ladder's pr stage ([`7b0f70f`](https://github.com/JLRoper/agent-worktree-gui/commit/7b0f70fd56a9d77744f8fe46c00641e5d4f6e941))

### Other

- chore: 1.80.1 - the version this landing carries ([`a659e34`](https://github.com/JLRoper/agent-worktree-gui/commit/a659e342a691cf51167e04f565342d5e3baf25a6))
- chore: 1.80.5 - the version this landing carries ([`f063ef8`](https://github.com/JLRoper/agent-worktree-gui/commit/f063ef82f74ef9f187545bccdc4dff1b5dcf7590))

## v1.80.4 — 2026-11-09 · 2 commits

[`dd79519`](https://github.com/JLRoper/agent-worktree-gui/commit/dd795193bf72a40510c5437b236ae13ac6b5c1ec) · [compare v1.80.3...v1.80.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.3...v1.80.4)

### Fixed

- fix: the thinking toggle answers to the card's key and the turn's session ([`aa096f0`](https://github.com/JLRoper/agent-worktree-gui/commit/aa096f04f74be7d1239428529042da2f18d2a56d))

### Other

- chore: 1.80.4 - the version this landing carries ([`dd79519`](https://github.com/JLRoper/agent-worktree-gui/commit/dd795193bf72a40510c5437b236ae13ac6b5c1ec))

## v1.80.3 — 2026-11-09 · 2 commits

[`bb9cbe7`](https://github.com/JLRoper/agent-worktree-gui/commit/bb9cbe7acfba5a5703076225d7cca4beba574dda) · [compare v1.80.0...v1.80.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.80.0...v1.80.3)

### Fixed

- fix: route a review comment to the answer stage before the approval (#677) ([`bb9cbe7`](https://github.com/JLRoper/agent-worktree-gui/commit/bb9cbe7acfba5a5703076225d7cca4beba574dda))

### Docs & tests

- docs: render the changelog - 523 releases ([`10c1365`](https://github.com/JLRoper/agent-worktree-gui/commit/10c136588c2ef1575efdfde15bc1d70bc8a4ff9c))

## v1.80.0 — 2026-11-09 · 1 commit

[`548f8a6`](https://github.com/JLRoper/agent-worktree-gui/commit/548f8a6edaaca9fd86286fddc2d1844b9e2049bb) · [compare v1.78.0...v1.80.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.78.0...v1.80.0)

### Other

- chore: 1.80.0 - the version this landing carries ([`548f8a6`](https://github.com/JLRoper/agent-worktree-gui/commit/548f8a6edaaca9fd86286fddc2d1844b9e2049bb))

## v1.79.0 — 2026-11-09 · 3 commits

[`b36532d`](https://github.com/JLRoper/agent-worktree-gui/commit/b36532d3442699de887b5ee1b0203158a99fe4c6) · [compare v1.77.1...v1.79.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.77.1...v1.79.0)

### Added

- feat: ERROR/WARN/INFO/DEBUG/TRACE levels + stall and stream diagnostics ([`e9f8dfd`](https://github.com/JLRoper/agent-worktree-gui/commit/e9f8dfd7acbc4be7616d528bc704415dae2e008f))

### Docs & tests

- docs: record the ladder's push and PR stages ([`b2f0ab2`](https://github.com/JLRoper/agent-worktree-gui/commit/b2f0ab2829393e4b4135e46d307b4cd1d5f8383a))

### Other

- chore: 1.79.0 - the version this landing carries ([`b36532d`](https://github.com/JLRoper/agent-worktree-gui/commit/b36532d3442699de887b5ee1b0203158a99fe4c6))

## v1.78.0 — 2026-11-09 · 3 commits

[`bf4b57b`](https://github.com/JLRoper/agent-worktree-gui/commit/bf4b57b0d7401677f13c35027a903459355ee96e) · [compare v1.79.0...v1.78.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.79.0...v1.78.0)

### Added

- feat: the update chip expands into the releases a reload would pick up ([`bf4b57b`](https://github.com/JLRoper/agent-worktree-gui/commit/bf4b57b0d7401677f13c35027a903459355ee96e))

### Docs & tests

- docs: render the changelog - 521 releases ([`47ee919`](https://github.com/JLRoper/agent-worktree-gui/commit/47ee919b6c5b4840aa2a50d8c8afac285c4fcb60))

### Other

- Cut the round's parent tree for a filed row, and keep a live round's row from settling ([`4b06bbe`](https://github.com/JLRoper/agent-worktree-gui/commit/4b06bbec9632ea1870ac91a56603b1f33fcf72fd))

## v1.77.1 — 2026-11-09 · 4 commits

[`52e3127`](https://github.com/JLRoper/agent-worktree-gui/commit/52e31277c9287eb71e3a8d608a3991081005bf9c) · [compare v1.77.0...v1.77.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.77.0...v1.77.1)

### Docs & tests

- docs: render the changelog - 519 releases ([`a9d54d1`](https://github.com/JLRoper/agent-worktree-gui/commit/a9d54d194f760e5c343e3e7ec2abe8dace3620a9))
- docs: render the changelog - 519 releases ([`57de1d5`](https://github.com/JLRoper/agent-worktree-gui/commit/57de1d5413af6bc9753af881df752f831b4dc03f))
- docs: walk the GitHub ladder and file its two next moves ([`4ff3ab7`](https://github.com/JLRoper/agent-worktree-gui/commit/4ff3ab7e9727ce941fed5e3a7910dc9daa00039a))

### Other

- chore: 1.77.1 - the version this landing carries ([`52e3127`](https://github.com/JLRoper/agent-worktree-gui/commit/52e31277c9287eb71e3a8d608a3991081005bf9c))

## v1.77.0 — 2026-11-09 · 4 commits

[`b00d4be`](https://github.com/JLRoper/agent-worktree-gui/commit/b00d4be3278a9577cb6da0343bd4c2f9a8911643) · [compare v1.76.28...v1.77.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.28...v1.77.0)

### Added

- feat: keep another project's docs commit out of the changelog ([`e4aa989`](https://github.com/JLRoper/agent-worktree-gui/commit/e4aa989c263a9f41c5bdec005fbb18241f08cee9))

### Docs & tests

- docs: render the changelog - 518 releases ([`4dd7943`](https://github.com/JLRoper/agent-worktree-gui/commit/4dd794383eddcbf685834cd30263b03ab37133de))
- docs: delete the retest and deploy reports copied in from another project ([`00e35f2`](https://github.com/JLRoper/agent-worktree-gui/commit/00e35f2c6f67c5512eec846d5954a69b96b2d5a5))

### Other

- chore: 1.77.0 - the version this landing carries ([`b00d4be`](https://github.com/JLRoper/agent-worktree-gui/commit/b00d4be3278a9577cb6da0343bd4c2f9a8911643))

## v1.76.28 — 2026-11-09 · 3 commits

[`daaa137`](https://github.com/JLRoper/agent-worktree-gui/commit/daaa137f1671837b0bb8e09e48892b08e85696db) · [compare v1.76.27...v1.76.28](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.27...v1.76.28)

### Fixed

- fix: a child row on the chart draws one L, not two ([`af1399d`](https://github.com/JLRoper/agent-worktree-gui/commit/af1399d14bdceecb53077af426139c82cb2651cc))

### Docs & tests

- docs: render the changelog - 517 releases ([`621ff6c`](https://github.com/JLRoper/agent-worktree-gui/commit/621ff6c6245e6fcfd298a6a29a3a13a7b6e53325))

### Other

- chore: 1.76.28 - the version this landing carries ([`daaa137`](https://github.com/JLRoper/agent-worktree-gui/commit/daaa137f1671837b0bb8e09e48892b08e85696db))

## v1.76.27 — 2026-11-09 · 1 commit

[`3c0d4d8`](https://github.com/JLRoper/agent-worktree-gui/commit/3c0d4d884b031af6fd21a202630dc985d110a158) · [compare v1.76.25...v1.76.27](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.25...v1.76.27)

### Added

- feat: a clarify question links its URL and reads as one sentence ([`3c0d4d8`](https://github.com/JLRoper/agent-worktree-gui/commit/3c0d4d884b031af6fd21a202630dc985d110a158))

## v1.76.25 — 2026-11-09 · 4 commits

[`b122608`](https://github.com/JLRoper/agent-worktree-gui/commit/b122608741b8f2116bbe1150e40e475103a894ac) · [compare v1.76.24...v1.76.25](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.24...v1.76.25)

### Docs & tests

- docs: name the retest evidence without machine paths ([`64f6eaa`](https://github.com/JLRoper/agent-worktree-gui/commit/64f6eaa44c4a3753fbb2845cc5c10c43a21bb9e5))
- docs: render the changelog - 515 releases ([`15368d8`](https://github.com/JLRoper/agent-worktree-gui/commit/15368d8f136c4ee68b1e342036c4c7b967739ee1))
- docs: map the landing stages and name the SEFL refusal test ([`28cfab5`](https://github.com/JLRoper/agent-worktree-gui/commit/28cfab5c0e5cd8411092f24bef4650ab6470bf10))

### Other

- chore: 1.76.25 - the version this landing carries ([`b122608`](https://github.com/JLRoper/agent-worktree-gui/commit/b122608741b8f2116bbe1150e40e475103a894ac))

## v1.76.24 — 2026-11-09 · 1 commit

[`f8df153`](https://github.com/JLRoper/agent-worktree-gui/commit/f8df15332ef91a8662ddd00216fc76d0af1d1a5f) · [compare v1.76.23...v1.76.24](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.23...v1.76.24)

### Other

- chore: 1.76.24 - the version this landing carries ([`f8df153`](https://github.com/JLRoper/agent-worktree-gui/commit/f8df15332ef91a8662ddd00216fc76d0af1d1a5f))

## v1.76.23 — 2026-11-09 · 2 commits

[`e1ed843`](https://github.com/JLRoper/agent-worktree-gui/commit/e1ed843c86f770ae0a16d47085855cf0c6417e5e) · [compare v1.76.22...v1.76.23](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.22...v1.76.23)

### Fixed

- fix: the command audit sweeps every assistant thread ([`ee9ad56`](https://github.com/JLRoper/agent-worktree-gui/commit/ee9ad56736274036ee1ef2ec7dfeea0cfc35347d))

### Other

- chore: 1.76.23 - the version this landing carries ([`e1ed843`](https://github.com/JLRoper/agent-worktree-gui/commit/e1ed843c86f770ae0a16d47085855cf0c6417e5e))

## v1.76.22 — 2026-11-09 · 4 commits

[`a129ffd`](https://github.com/JLRoper/agent-worktree-gui/commit/a129ffdc7fcb0d07e4924f3e629da56429442861) · [compare v1.76.21...v1.76.22](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.21...v1.76.22)

### Fixed

- fix: a held steer survives a turn somebody else starts ([`bf51d5f`](https://github.com/JLRoper/agent-worktree-gui/commit/bf51d5f8daa9a6b75077118fd1d5c6dd27247c59))

### Docs & tests

- docs: the Board round's pipeline report, measured from its own ledger ([`63264c8`](https://github.com/JLRoper/agent-worktree-gui/commit/63264c812e84663587cd751e56bed4e65b8a4e6e))
- docs: render the changelog - 512 releases ([`b6f17ba`](https://github.com/JLRoper/agent-worktree-gui/commit/b6f17ba8a5ef89c47f73ddc103ca22c331e37c4f))

### Other

- chore: 1.76.22 - the version this landing carries ([`a129ffd`](https://github.com/JLRoper/agent-worktree-gui/commit/a129ffdc7fcb0d07e4924f3e629da56429442861))

## v1.76.21 — 2026-11-09 · 2 commits

[`f044517`](https://github.com/JLRoper/agent-worktree-gui/commit/f044517c781cd5b71e7d2f9170d39c5c4f717bf3) · [compare v1.76.20...v1.76.21](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.20...v1.76.21)

### Docs & tests

- docs: render the changelog - 511 releases ([`0a51875`](https://github.com/JLRoper/agent-worktree-gui/commit/0a5187576af257202d5701d9d4ef1f1a0540ea7e))

### Other

- chore: 1.76.21 - the version this landing carries ([`f044517`](https://github.com/JLRoper/agent-worktree-gui/commit/f044517c781cd5b71e7d2f9170d39c5c4f717bf3))

## v1.76.20 — 2026-11-09 · 2 commits

[`aefc490`](https://github.com/JLRoper/agent-worktree-gui/commit/aefc4900d9a70673209f8148a9bee8c07d9e7710) · [compare v1.76.19...v1.76.20](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.19...v1.76.20)

### Docs & tests

- docs: render the changelog - 510 releases ([`064eefa`](https://github.com/JLRoper/agent-worktree-gui/commit/064eefa3a1eed54707cf39cb437a1cca4da73c11))

### Other

- Record the email-multi rollup as the first project runbook ([`aefc490`](https://github.com/JLRoper/agent-worktree-gui/commit/aefc4900d9a70673209f8148a9bee8c07d9e7710))

## v1.76.19 — 2026-11-09 · 3 commits

[`c7a9639`](https://github.com/JLRoper/agent-worktree-gui/commit/c7a9639c89542cd22048d4756178212604756fac) · [compare v1.76.18...v1.76.19](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.18...v1.76.19)

### Docs & tests

- docs: render the changelog - 509 releases ([`a6ffaf2`](https://github.com/JLRoper/agent-worktree-gui/commit/a6ffaf2495e0cdbf6fc2cff861f881d8b587c587))
- docs: the Board round's corrected ledger lands under its own dir ([`c7a9639`](https://github.com/JLRoper/agent-worktree-gui/commit/c7a9639c89542cd22048d4756178212604756fac))

### Other

- chore: the absolute-path gate reads clean on this tree again ([`3e9e316`](https://github.com/JLRoper/agent-worktree-gui/commit/3e9e316739d2e5fce3f54a7a4cf238b69d498196))

## v1.76.18 — 2026-11-09 · 10 commits

[`ee60551`](https://github.com/JLRoper/agent-worktree-gui/commit/ee605519c2398705cfe5259a2d567a1e328b9450) · [compare v1.76.16...v1.76.18](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.16...v1.76.18)

### Fixed

- fix: the host hold covers every path, and a restart helper no longer kills itself ([`d937726`](https://github.com/JLRoper/agent-worktree-gui/commit/d9377266b42299a768bae6b92b622a880a76628b))
- fix: the chart paints a round's own names from the record, not from one browser ([`5ed7f60`](https://github.com/JLRoper/agent-worktree-gui/commit/5ed7f60440347f27c0ccc731e4b6c62e8b2ed514))
- fix: a settings write survives a slow panel instead of being called unsaved ([`3b33c85`](https://github.com/JLRoper/agent-worktree-gui/commit/3b33c85cf53af66df5cb9fc010ecd180ba64cf51))
- fix: discovery waits for the loop once, not once per folder ([`8399c24`](https://github.com/JLRoper/agent-worktree-gui/commit/8399c24f7eec6a37482e8ffae509e87e8c96ccc7))

### Docs & tests

- docs: render the changelog - 507 releases ([`2bb2c65`](https://github.com/JLRoper/agent-worktree-gui/commit/2bb2c6556133d32fea71b07450ce92386ba7c545))
- docs: render the changelog - 508 releases ([`0439983`](https://github.com/JLRoper/agent-worktree-gui/commit/0439983964d43aa2cc9ed62ae82ee15d9302f996))
- test: measure the slow panel's two passes and prove the settings write end to end ([`a5467ee`](https://github.com/JLRoper/agent-worktree-gui/commit/a5467ee4e2ba705b2f368809aa3cfa3c02dae0ba))
- docs: the 5.8 s discovery and the 1200 ms bundle scan, measured ([`5abf476`](https://github.com/JLRoper/agent-worktree-gui/commit/5abf4763a321a92c6c993d9570fbf5376f03cfd0))

### Other

- chore: 1.76.15 - the version this landing carries ([`00039bc`](https://github.com/JLRoper/agent-worktree-gui/commit/00039bc82a83fb57b6462dda31940f12eb703b70))
- chore: 1.76.18 - the version this landing carries ([`ee60551`](https://github.com/JLRoper/agent-worktree-gui/commit/ee605519c2398705cfe5259a2d567a1e328b9450))

## v1.76.16 — 2026-11-09 · 3 commits

[`8700437`](https://github.com/JLRoper/agent-worktree-gui/commit/870043787967cc50ab958f1dea82b68ab1b49922) · [compare v1.76.15...v1.76.16](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.15...v1.76.16)

### Fixed

- fix: one stage-run id names one run, a link cannot erase a park, done keeps its start ([`c067c25`](https://github.com/JLRoper/agent-worktree-gui/commit/c067c25c21aeee3f6f98cce8b21a60a9cc34b803))

### Docs & tests

- docs: the General preset-strip round's ledger lands under its own dir ([`7bc1cb5`](https://github.com/JLRoper/agent-worktree-gui/commit/7bc1cb561e1f7344f4e96408abfb05275a00c5b5))

### Other

- chore: 1.76.16 - the version this landing carries ([`8700437`](https://github.com/JLRoper/agent-worktree-gui/commit/870043787967cc50ab958f1dea82b68ab1b49922))

## v1.76.15 — 2026-11-09 · 2 commits

[`00039bc`](https://github.com/JLRoper/agent-worktree-gui/commit/00039bc82a83fb57b6462dda31940f12eb703b70) · [compare v1.76.14...v1.76.15](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.14...v1.76.15)

### Fixed

- fix: the host hold covers every path, and a restart helper no longer kills itself ([`d937726`](https://github.com/JLRoper/agent-worktree-gui/commit/d9377266b42299a768bae6b92b622a880a76628b))

### Other

- chore: 1.76.15 - the version this landing carries ([`00039bc`](https://github.com/JLRoper/agent-worktree-gui/commit/00039bc82a83fb57b6462dda31940f12eb703b70))

## v1.76.14 — 2026-11-09 · 6 commits

[`b7394d4`](https://github.com/JLRoper/agent-worktree-gui/commit/b7394d4ce87931d342ed580773cdae341c6f6ec9) · [compare v1.76.12...v1.76.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.12...v1.76.14)

### Added

- feat: read the fleet's token cache story out of agent.log ([`e6a1a70`](https://github.com/JLRoper/agent-worktree-gui/commit/e6a1a706d22230ab2a597fb276a194a4e30c4a9a))

### Fixed

- fix: a one-stage round with a parent tree assembles instead of being refused ([`b7394d4`](https://github.com/JLRoper/agent-worktree-gui/commit/b7394d4ce87931d342ed580773cdae341c6f6ec9))

### Docs & tests

- docs: render the changelog - 504 releases ([`ed8eb1f`](https://github.com/JLRoper/agent-worktree-gui/commit/ed8eb1f3f2eaaf67fb499d5fc6a66b2d59e41fdd))
- docs: render the changelog - 505 releases ([`b2ff5d4`](https://github.com/JLRoper/agent-worktree-gui/commit/b2ff5d4a7882dd0de3f48a6f2ead47bacc086485))
- docs: render the changelog - 505 releases ([`bbd31fe`](https://github.com/JLRoper/agent-worktree-gui/commit/bbd31fe6c6e7333ab24cf38010a44ac37cadd781))

### Other

- chore: 1.76.13 - the version this landing carries ([`897dc66`](https://github.com/JLRoper/agent-worktree-gui/commit/897dc66dbee525b5924b747da064fa9e56008609))

## v1.76.13 — 2026-11-09 · 3 commits

[`897dc66`](https://github.com/JLRoper/agent-worktree-gui/commit/897dc66dbee525b5924b747da064fa9e56008609) · [compare v1.76.11...v1.76.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.11...v1.76.13)

### Added

- feat: read the fleet's token cache story out of agent.log ([`e6a1a70`](https://github.com/JLRoper/agent-worktree-gui/commit/e6a1a706d22230ab2a597fb276a194a4e30c4a9a))

### Docs & tests

- docs: render the changelog - 503 releases ([`b2fc094`](https://github.com/JLRoper/agent-worktree-gui/commit/b2fc094a5245a9874926162f8b77ac5509c9e6d5))

### Other

- chore: 1.76.13 - the version this landing carries ([`897dc66`](https://github.com/JLRoper/agent-worktree-gui/commit/897dc66dbee525b5924b747da064fa9e56008609))

## v1.76.12 — 2026-11-09 · 2 commits

[`f4cdd0d`](https://github.com/JLRoper/agent-worktree-gui/commit/f4cdd0d759a9f2131a918ce4b1f801ecc4f9d3e3) · [compare v1.76.11...v1.76.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.11...v1.76.12)

### Performance

- perf: the store-atomic reader reads a buffer, so the gate holds 580 reads a second ([`f4cdd0d`](https://github.com/JLRoper/agent-worktree-gui/commit/f4cdd0d759a9f2131a918ce4b1f801ecc4f9d3e3))

### Docs & tests

- docs: render the changelog - 503 releases ([`b2fc094`](https://github.com/JLRoper/agent-worktree-gui/commit/b2fc094a5245a9874926162f8b77ac5509c9e6d5))

## v1.76.11 — 2026-11-09 · 3 commits

[`f5dbe47`](https://github.com/JLRoper/agent-worktree-gui/commit/f5dbe477b1c34ce765cb049db2f9522d21d498e7) · [compare v1.76.10...v1.76.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.10...v1.76.11)

### Added

- feat: an unattached card names its worktree, and its picker offers it ([`2f1948e`](https://github.com/JLRoper/agent-worktree-gui/commit/2f1948e14c3abc73a911bddfdd1976c93b3171e1))

### Fixed

- fix: the job store is written atomically, so a reader never sees a fragment ([`f5dbe47`](https://github.com/JLRoper/agent-worktree-gui/commit/f5dbe477b1c34ce765cb049db2f9522d21d498e7))

### Docs & tests

- docs: render the changelog - 502 releases ([`2267267`](https://github.com/JLRoper/agent-worktree-gui/commit/2267267c466def09a9f12dc948d4fb71efa0d3f3))

## v1.76.10 — 2026-11-09 · 2 commits

[`399bbcd`](https://github.com/JLRoper/agent-worktree-gui/commit/399bbcdc5ca2ee5c677ee7eae51c4cf0f0e1a604) · [compare v1.76.9...v1.76.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.9...v1.76.10)

### Docs & tests

- docs: render the changelog - 501 releases ([`b797113`](https://github.com/JLRoper/agent-worktree-gui/commit/b79711377b5b0c4c7760b56b349eb8299808bee0))

### Other

- chore: 1.76.10 - the version this landing carries ([`399bbcd`](https://github.com/JLRoper/agent-worktree-gui/commit/399bbcdc5ca2ee5c677ee7eae51c4cf0f0e1a604))

## v1.76.9 — 2026-11-09 · 4 commits

[`f87a810`](https://github.com/JLRoper/agent-worktree-gui/commit/f87a8107d12c647e89006341ee8257df358803c6) · [compare v1.76.8...v1.76.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.8...v1.76.9)

### Fixed

- fix: a pipeline row's liveness reads its round, not its dead link ([`01c64b8`](https://github.com/JLRoper/agent-worktree-gui/commit/01c64b80a2d5b38694aebba29595bfa750fec6bc))

### Docs & tests

- docs: render the changelog - 499 releases ([`64d888c`](https://github.com/JLRoper/agent-worktree-gui/commit/64d888cae0b20706603897b4aa524927af60201f))
- docs: render the changelog - 500 releases ([`d2f8b3d`](https://github.com/JLRoper/agent-worktree-gui/commit/d2f8b3d3b08f8f16d552ce5d6d9f4c303bb2b886))

### Other

- chore: 1.76.9 - the version this landing carries ([`f87a810`](https://github.com/JLRoper/agent-worktree-gui/commit/f87a8107d12c647e89006341ee8257df358803c6))

## v1.76.8 — 2026-11-09 · 2 commits

[`787ed9c`](https://github.com/JLRoper/agent-worktree-gui/commit/787ed9c4d2136ae4859c0a72852f91c99470ee9c) · [compare v1.76.7...v1.76.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.7...v1.76.8)

### Fixed

- fix: take the child kills and the state writes off the event loop ([`c022ff3`](https://github.com/JLRoper/agent-worktree-gui/commit/c022ff3721534ce1482bc2e2ca19a4bc389db668))

### Other

- chore: 1.76.8 - the version this landing carries ([`787ed9c`](https://github.com/JLRoper/agent-worktree-gui/commit/787ed9c4d2136ae4859c0a72852f91c99470ee9c))

## v1.76.7 — 2026-11-09 · 4 commits

[`04c737c`](https://github.com/JLRoper/agent-worktree-gui/commit/04c737cac2a6da08922c7dc4cce8ad70b950e399) · [compare v1.76.5...v1.76.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.5...v1.76.7)

### Fixed

- fix: the round D evidence names its trees relatively ([`3dc8304`](https://github.com/JLRoper/agent-worktree-gui/commit/3dc830480a43167a35c1070e9ec8c30fe8a78d0e))

### Docs & tests

- docs: render the changelog - 498 releases ([`7611c37`](https://github.com/JLRoper/agent-worktree-gui/commit/7611c37b790c78cdbf2cef58ba7cbcf76d977733))
- docs: 1.76.7 - patch: three rounds on the parent-tree model ([`04c737c`](https://github.com/JLRoper/agent-worktree-gui/commit/04c737cac2a6da08922c7dc4cce8ad70b950e399))

### Other

- chore: allowlist two round-D records for the paths they name ([`d64f878`](https://github.com/JLRoper/agent-worktree-gui/commit/d64f878b037dd9b0120f7906c902f70e56c9652b))

## v1.76.5 — 2026-11-09 · 6 commits

[`d28b774`](https://github.com/JLRoper/agent-worktree-gui/commit/d28b774b5a29de5cca033e9681f201f8dd5e9d81) · [compare v1.76.3...v1.76.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.3...v1.76.5)

### Added

- feat: the board's scan-roots block reads as one control group ([`3364a49`](https://github.com/JLRoper/agent-worktree-gui/commit/3364a49fa000996e97080b53462eb9e7abf760c7))

### Fixed

- fix: the add-folder hint keeps its example in the field title ([`8124cca`](https://github.com/JLRoper/agent-worktree-gui/commit/8124cca37b72b516092ff5a383729839d5a68cd1))

### Docs & tests

- docs: render the changelog - 497 releases ([`548ee47`](https://github.com/JLRoper/agent-worktree-gui/commit/548ee47605d9aeecfa5e39b8f120d6e010274787))
- docs: the accepted Board round's ledger lands beside the change ([`97e0390`](https://github.com/JLRoper/agent-worktree-gui/commit/97e0390a9da7a807aae962f1a6fd81907a070b71))

### Other

- chore: the ledger's measured paths are allowlisted as records ([`e1bc2fb`](https://github.com/JLRoper/agent-worktree-gui/commit/e1bc2fbcd75f876ffa22f80120212c3d1ad0e303))
- chore: 1.76.5 - the version this landing carries ([`d28b774`](https://github.com/JLRoper/agent-worktree-gui/commit/d28b774b5a29de5cca033e9681f201f8dd5e9d81))

## v1.76.3 — 2026-11-09 · 4 commits

[`17e66cd`](https://github.com/JLRoper/agent-worktree-gui/commit/17e66cd3367a4202379459d31e7ed9a841fafd28) · [compare v1.76.1...v1.76.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.1...v1.76.3)

### Docs & tests

- docs: render the changelog - 496 releases ([`99f2bd7`](https://github.com/JLRoper/agent-worktree-gui/commit/99f2bd777a2a24d1aedd903e9c4b24a4d9520c36))
- docs: probe evidence for round D stage 1 - name module line count and last commit ([`ea66e5a`](https://github.com/JLRoper/agent-worktree-gui/commit/ea66e5a11c97280f1a0a4cf5e75f3e278ab982c6))
- docs: conclude round D - the name module is 95 lines, unchanged since 62b0a71 ([`570a0a1`](https://github.com/JLRoper/agent-worktree-gui/commit/570a0a119de81385933cca9413ee0faea582bea1))

### Other

- chore: 1.76.3 - the version this landing carries ([`17e66cd`](https://github.com/JLRoper/agent-worktree-gui/commit/17e66cd3367a4202379459d31e7ed9a841fafd28))

## v1.76.1 — 2026-11-09 · 3 commits

[`37a48a3`](https://github.com/JLRoper/agent-worktree-gui/commit/37a48a3fb0c00ca1c2050bb3bc76f7ab15164e25) · [compare v1.76.0...v1.76.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.76.0...v1.76.1)

### Fixed

- fix: a closed PR reads none, and a cut takes a fresh name instead of a dead PR's branch ([`daedc55`](https://github.com/JLRoper/agent-worktree-gui/commit/daedc55e3a5f549b6d552845a4a15959fadb0e91))

### Docs & tests

- docs: render the changelog - 495 releases ([`7488d92`](https://github.com/JLRoper/agent-worktree-gui/commit/7488d92c7ffaa0fb609c09f2d2fa68fc5f38dc3b))

### Other

- chore: 1.76.1 - the version this landing carries ([`37a48a3`](https://github.com/JLRoper/agent-worktree-gui/commit/37a48a3fb0c00ca1c2050bb3bc76f7ab15164e25))

## v1.76.0 — 2026-11-09 · 4 commits

[`9539368`](https://github.com/JLRoper/agent-worktree-gui/commit/953936842b1f44249e4f6be63ea3d28483183a83) · [compare v1.75.0...v1.76.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.75.0...v1.76.0)

### Added

- feat: a pipeline run has one skill and one state printer ([`3fcabde`](https://github.com/JLRoper/agent-worktree-gui/commit/3fcabde39830747b615543400485ecd1201714f7))

### Docs & tests

- docs: render the changelog - 494 releases ([`8f614b7`](https://github.com/JLRoper/agent-worktree-gui/commit/8f614b7ba69b8591cde999b8dd9f5c57577847e0))
- docs: render the changelog - 494 releases ([`811e913`](https://github.com/JLRoper/agent-worktree-gui/commit/811e91310026995d997d06b55b126b32ce1545d6))

### Other

- chore: 1.76.0 - the version this landing carries ([`9539368`](https://github.com/JLRoper/agent-worktree-gui/commit/953936842b1f44249e4f6be63ea3d28483183a83))

## v1.75.0 — 2026-11-09 · 4 commits

[`53b525b`](https://github.com/JLRoper/agent-worktree-gui/commit/53b525b42dfee0768be80b73fa6c5f23efb71bdd) · [compare v1.74.0...v1.75.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.74.0...v1.75.0)

### Added

- feat: a round cuts one parent tree from origin/main, and one name describes its trees ([`62b0a71`](https://github.com/JLRoper/agent-worktree-gui/commit/62b0a71513763b876aec1df206eabd03b9a159be))

### Fixed

- fix: the digest test and its measurement name trees relatively ([`51e3004`](https://github.com/JLRoper/agent-worktree-gui/commit/51e3004f3b165e3bacb8619d7b18d7f059df8535))

### Docs & tests

- docs: render the changelog - 493 releases ([`0af2307`](https://github.com/JLRoper/agent-worktree-gui/commit/0af2307ac80feece92d3e1210575b87aedb200a1))

### Other

- chore: 1.75.0 - the version this landing carries ([`53b525b`](https://github.com/JLRoper/agent-worktree-gui/commit/53b525b42dfee0768be80b73fa6c5f23efb71bdd))

## v1.74.0 — 2026-11-09 · 3 commits

[`90ca9c6`](https://github.com/JLRoper/agent-worktree-gui/commit/90ca9c6ace9811709737841f73149f53aca07083) · [compare v1.73.6...v1.74.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.6...v1.74.0)

### Added

- feat: append the board digest as a tail and let a pointer read its turn back ([`e8e7119`](https://github.com/JLRoper/agent-worktree-gui/commit/e8e7119e2875d669e33d96140f05fd53184a9959))

### Docs & tests

- docs: render the changelog - 492 releases ([`dde9e7d`](https://github.com/JLRoper/agent-worktree-gui/commit/dde9e7dc60da68e286f5ff512a2924e1ffe4c742))

### Other

- chore: 1.74.0 - the version this landing carries ([`90ca9c6`](https://github.com/JLRoper/agent-worktree-gui/commit/90ca9c6ace9811709737841f73149f53aca07083))

## v1.73.6 — 2026-11-09 · 3 commits

[`7a38a3e`](https://github.com/JLRoper/agent-worktree-gui/commit/7a38a3e6f8cc243d2de12ac00a5326b6efe491d3) · [compare v1.73.5...v1.73.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.5...v1.73.6)

### Fixed

- fix: a stage's artifact is read in its own stage tree, not the round's ([`c3be81e`](https://github.com/JLRoper/agent-worktree-gui/commit/c3be81e1b999705c0c11a6bdb8b91b4518d50f77))

### Docs & tests

- docs: render the changelog - 491 releases ([`71353ec`](https://github.com/JLRoper/agent-worktree-gui/commit/71353ecc07576b2c470823b0d6a457d06f5760e9))

### Other

- chore: 1.73.6 - the version this landing carries ([`7a38a3e`](https://github.com/JLRoper/agent-worktree-gui/commit/7a38a3e6f8cc243d2de12ac00a5326b6efe491d3))

## v1.73.5 — 2026-11-09 · 2 commits

[`2a40bb8`](https://github.com/JLRoper/agent-worktree-gui/commit/2a40bb8cbb17cd9b34ca762ff3ae9619be0323c4) · [compare v1.73.4...v1.73.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.4...v1.73.5)

### Docs & tests

- docs: render the changelog - 490 releases ([`f6a2ab8`](https://github.com/JLRoper/agent-worktree-gui/commit/f6a2ab87fe2e987b2ff9966e46b393fe72a018bb))
- docs: 1.73.5 - patch: the AI factory POC report and API examples ([`2a40bb8`](https://github.com/JLRoper/agent-worktree-gui/commit/2a40bb8cbb17cd9b34ca762ff3ae9619be0323c4))

## v1.73.4 — 2026-11-09 · 2 commits

[`03d0485`](https://github.com/JLRoper/agent-worktree-gui/commit/03d0485cc72fe45faaf1835fac1646a0efc26bea) · [compare v1.73.3...v1.73.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.3...v1.73.4)

### Fixed

- fix: the folder card counts the folder, and the board becomes a chip ([`03d0485`](https://github.com/JLRoper/agent-worktree-gui/commit/03d0485cc72fe45faaf1835fac1646a0efc26bea))

### Docs & tests

- docs: render the changelog - 489 releases ([`69c1aba`](https://github.com/JLRoper/agent-worktree-gui/commit/69c1abaa3b529c27d3928acc0928cdb40b1e7ef9))

## v1.73.3 — 2026-11-09 · 3 commits

[`eb5abd0`](https://github.com/JLRoper/agent-worktree-gui/commit/eb5abd07d965ba335cac3ff2b3b2655e3b84dacc) · [compare v1.73.2...v1.73.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.2...v1.73.3)

### Docs & tests

- docs: render the changelog - 488 releases ([`be8bb54`](https://github.com/JLRoper/agent-worktree-gui/commit/be8bb544fa0654a1869884eb59c466956e33d885))
- docs: add the n8n POC report and its captures ([`ccefa9f`](https://github.com/JLRoper/agent-worktree-gui/commit/ccefa9fd3a7bd37be74ac721df3a5b8ede91a95f))

### Other

- chore: 1.73.3 - the version this landing carries ([`eb5abd0`](https://github.com/JLRoper/agent-worktree-gui/commit/eb5abd07d965ba335cac3ff2b3b2655e3b84dacc))

## v1.73.2 — 2026-11-09 · 3 commits

[`1f00a50`](https://github.com/JLRoper/agent-worktree-gui/commit/1f00a5067618464eef91916694820a1c61687681) · [compare v1.73.1...v1.73.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.1...v1.73.2)

### Added

- feat: the worker brief tells a worker when to ask with clarify ([`c0b5fef`](https://github.com/JLRoper/agent-worktree-gui/commit/c0b5fef0e1a3fb8be46dd8c3b878c14c042412eb))

### Docs & tests

- docs: render the changelog - 487 releases ([`9de9167`](https://github.com/JLRoper/agent-worktree-gui/commit/9de9167b7bd1fef6a072774f0986c0dba2c2b879))

### Other

- chore: 1.73.2 - the version this landing carries ([`1f00a50`](https://github.com/JLRoper/agent-worktree-gui/commit/1f00a5067618464eef91916694820a1c61687681))

## v1.73.1 — 2026-11-09 · 3 commits

[`bb228f2`](https://github.com/JLRoper/agent-worktree-gui/commit/bb228f2292ddaef30e16ca525429d4fe6f66b781) · [compare v1.73.0...v1.73.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.73.0...v1.73.1)

### Fixed

- fix: the pipeline window's current-stage block gives each fact its own line ([`6479816`](https://github.com/JLRoper/agent-worktree-gui/commit/64798161a00f334c655c1630e3bf0462ccdb2267))

### Docs & tests

- docs: render the changelog - 486 releases ([`ef49c1b`](https://github.com/JLRoper/agent-worktree-gui/commit/ef49c1b7d3b0a1214ec8b4154dfe849bcb7a4b87))

### Other

- chore: 1.73.1 - the version this landing carries ([`bb228f2`](https://github.com/JLRoper/agent-worktree-gui/commit/bb228f2292ddaef30e16ca525429d4fe6f66b781))

## v1.73.0 — 2026-11-09 · 4 commits

[`d65bbb0`](https://github.com/JLRoper/agent-worktree-gui/commit/d65bbb0b5d7067e7408db67762402aa8360c3fa1) · [compare v1.72.0...v1.73.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.72.0...v1.73.0)

### Added

- feat: a per-stage round assembles one branch before it lands ([`4fcaacf`](https://github.com/JLRoper/agent-worktree-gui/commit/4fcaacff498b79938c92584b162aac65692c1275))

### Fixed

- fix: the backoff fixture names a relative checkout, so the push gate passes ([`d433e2e`](https://github.com/JLRoper/agent-worktree-gui/commit/d433e2e5f17f1238788cfe496ea02ff19d1d50d1))

### Docs & tests

- docs: render the changelog - 485 releases ([`0d8d878`](https://github.com/JLRoper/agent-worktree-gui/commit/0d8d878cd1593bc2201cdd4c7bc1d6152ee3fccd))

### Other

- chore: 1.73.0 - the version this landing carries ([`d65bbb0`](https://github.com/JLRoper/agent-worktree-gui/commit/d65bbb0b5d7067e7408db67762402aa8360c3fa1))

## v1.72.0 — 2026-11-09 · 2 commits

[`c099256`](https://github.com/JLRoper/agent-worktree-gui/commit/c0992565b5284f5566fbdcae2d820c64d21a066d) · [compare v1.71.13...v1.72.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.13...v1.72.0)

### Added

- feat: a Prompt tab draws the prompt's own budget, section by section ([`c099256`](https://github.com/JLRoper/agent-worktree-gui/commit/c0992565b5284f5566fbdcae2d820c64d21a066d))

### Docs & tests

- docs: render the changelog - 484 releases ([`2cd4d60`](https://github.com/JLRoper/agent-worktree-gui/commit/2cd4d607ec81c26d9df0fcb43d4b1d09a8a8f40c))

## v1.71.13 — 2026-11-09 · 2 commits

[`eb65ff3`](https://github.com/JLRoper/agent-worktree-gui/commit/eb65ff3da53141a9ff79237e6f05342e6aa3f0da) · [compare v1.71.12...v1.71.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.12...v1.71.13)

### Fixed

- fix: the gate's own paths - a checkout placeholder, and a fixture path it reads ([`929a81a`](https://github.com/JLRoper/agent-worktree-gui/commit/929a81a58fad5b6d6db8048d41e24428c44ae9fd))
- fix: the run's own tree decides its row, and a missing row is cut into the board ([`eb65ff3`](https://github.com/JLRoper/agent-worktree-gui/commit/eb65ff3da53141a9ff79237e6f05342e6aa3f0da))

## v1.71.12 — 2026-11-09 · 7 commits

[`ed23e54`](https://github.com/JLRoper/agent-worktree-gui/commit/ed23e54d32a95324772ed30cbe1a1f6ebf08f209) · [compare v1.71.11...v1.71.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.11...v1.71.12)

### Added

- feat: focused tests follow imports, and the worker brief runs them while it works ([`749cd2e`](https://github.com/JLRoper/agent-worktree-gui/commit/749cd2e19d375ff5852525d3d741c0a70e740d25))

### Docs & tests

- docs: the gui-improve walk, measured from row 256's own records ([`69fcca3`](https://github.com/JLRoper/agent-worktree-gui/commit/69fcca30c2760d17a35b26fd6da95eb9d9517a10))
- docs: count the report's evidence in blobs, and keep its commands relative ([`d4f8217`](https://github.com/JLRoper/agent-worktree-gui/commit/d4f8217e038858c6ad2807463aa6c7ea64df20ff))
- docs: render the changelog - 481 releases ([`1e986af`](https://github.com/JLRoper/agent-worktree-gui/commit/1e986af0c46763e0cca0ccf0e0561a83dc2e6729))
- docs: render the changelog - 482 releases ([`f2bbaec`](https://github.com/JLRoper/agent-worktree-gui/commit/f2bbaec6c1153ec7d66d947d00516c652da89358))

### Other

- chore: 1.71.9 - the version this landing carries ([`36537ce`](https://github.com/JLRoper/agent-worktree-gui/commit/36537cee2e5500afc249baa512eea0674b962d8b))
- chore: 1.71.12 - the version this landing carries ([`ed23e54`](https://github.com/JLRoper/agent-worktree-gui/commit/ed23e54d32a95324772ed30cbe1a1f6ebf08f209))

## v1.71.11 — 2026-11-09 · 2 commits

[`8c8e260`](https://github.com/JLRoper/agent-worktree-gui/commit/8c8e260fda3597d0a0d8079937063065a873aaaf) · [compare v1.71.9...v1.71.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.9...v1.71.11)

### Fixed

- fix: a host that does not answer is held back, not asked again on every TTL ([`71c3446`](https://github.com/JLRoper/agent-worktree-gui/commit/71c34468dfc29086203d815384c4191c029a6ea5))

### Other

- chore: 1.71.11 - the version this landing carries ([`8c8e260`](https://github.com/JLRoper/agent-worktree-gui/commit/8c8e260fda3597d0a0d8079937063065a873aaaf))

## v1.71.9 — 2026-11-09 · 4 commits

[`36537ce`](https://github.com/JLRoper/agent-worktree-gui/commit/36537cee2e5500afc249baa512eea0674b962d8b) · [compare v1.71.7...v1.71.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.7...v1.71.9)

### Docs & tests

- docs: render the changelog - 480 releases ([`f4f32de`](https://github.com/JLRoper/agent-worktree-gui/commit/f4f32de4a6c59d9daa7367acdc02f1839ddc39ad))
- docs: the gui-improve walk, measured from row 256's own records ([`69fcca3`](https://github.com/JLRoper/agent-worktree-gui/commit/69fcca30c2760d17a35b26fd6da95eb9d9517a10))
- docs: count the report's evidence in blobs, and keep its commands relative ([`d4f8217`](https://github.com/JLRoper/agent-worktree-gui/commit/d4f8217e038858c6ad2807463aa6c7ea64df20ff))

### Other

- chore: 1.71.9 - the version this landing carries ([`36537ce`](https://github.com/JLRoper/agent-worktree-gui/commit/36537cee2e5500afc249baa512eea0674b962d8b))

## v1.71.7 — 2026-11-09 · 3 commits

[`c5b7e13`](https://github.com/JLRoper/agent-worktree-gui/commit/c5b7e132abcd8911416e0fa9dc5dce36897cf078) · [compare v1.71.6...v1.71.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.6...v1.71.7)

### Added

- feat: the worker brief carries the dash rule ([`3334fcb`](https://github.com/JLRoper/agent-worktree-gui/commit/3334fcba1c9363651cd2439f143b9b9eeb8ef0e1))

### Docs & tests

- docs: render the changelog - 479 releases ([`29e5620`](https://github.com/JLRoper/agent-worktree-gui/commit/29e56207761ce101fd909b3a678202bc895dada8))

### Other

- chore: 1.71.7 - the version this landing carries ([`c5b7e13`](https://github.com/JLRoper/agent-worktree-gui/commit/c5b7e132abcd8911416e0fa9dc5dce36897cf078))

## v1.71.6 — 2026-11-09 · 2 commits

[`a279c77`](https://github.com/JLRoper/agent-worktree-gui/commit/a279c77c0b2e4871dd048f32458ec392f11e755a) · [compare v1.71.2...v1.71.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.2...v1.71.6)

### Fixed

- fix: cap the assistant pad at the number a turn actually reads ([`a279c77`](https://github.com/JLRoper/agent-worktree-gui/commit/a279c77c0b2e4871dd048f32458ec392f11e755a))

### Docs & tests

- docs: render the changelog - 478 releases ([`3e1a4fb`](https://github.com/JLRoper/agent-worktree-gui/commit/3e1a4fb41e5640b8c78bd230414e8c7592c63106))

## v1.71.2 — 2026-11-09 · 3 commits

[`b9d2e01`](https://github.com/JLRoper/agent-worktree-gui/commit/b9d2e010c5171793cdf001c2b57d50300a60d0c4) · [compare v1.71.0...v1.71.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.71.0...v1.71.2)

### Docs & tests

- docs: render the changelog - 477 releases ([`f0b80c7`](https://github.com/JLRoper/agent-worktree-gui/commit/f0b80c7d74480a389fcce38f39cf2b5471a03d1e))
- docs: a Qdrant POC over the panel's reports, every call recorded ([`211db8e`](https://github.com/JLRoper/agent-worktree-gui/commit/211db8e9397580494fe682d2f86a9d405b6495dd))

### Other

- chore: 1.71.2 - the version this landing carries ([`b9d2e01`](https://github.com/JLRoper/agent-worktree-gui/commit/b9d2e010c5171793cdf001c2b57d50300a60d0c4))

## v1.71.0 — 2026-11-09 · 6 commits

[`251e645`](https://github.com/JLRoper/agent-worktree-gui/commit/251e6458948563146fa69adfb67f3378358097c1) · [compare v1.70.6...v1.71.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.6...v1.71.0)

### Added

- feat: a project's rules live on its own config row ([`12ef2e8`](https://github.com/JLRoper/agent-worktree-gui/commit/12ef2e8acb2b23579b86ca2ba44513b6394d14c4))
- feat: /api/project-rules reads and replaces a project's rules ([`0adced7`](https://github.com/JLRoper/agent-worktree-gui/commit/0adced76b95918cf42e503adc32c10b578268802))
- feat: a rules chip beside the host chip, and the grey strip's stack ([`62ba4e8`](https://github.com/JLRoper/agent-worktree-gui/commit/62ba4e88a5dfd05eb00a252a4713ecd55e953342))

### Fixed

- fix: the push gate's propose assertion matches the copy the row draws ([`31d57cf`](https://github.com/JLRoper/agent-worktree-gui/commit/31d57cf18f67909c03d0dd2a6c58241c13bfad62))

### Docs & tests

- docs: render the changelog - 476 releases ([`73010af`](https://github.com/JLRoper/agent-worktree-gui/commit/73010af4fb240f8964814dc9be32bbb47f32b4aa))

### Other

- chore: 1.71.0 - the version this landing carries ([`251e645`](https://github.com/JLRoper/agent-worktree-gui/commit/251e6458948563146fa69adfb67f3378358097c1))

## v1.70.6 — 2026-11-09 · 4 commits

[`ec1a9a9`](https://github.com/JLRoper/agent-worktree-gui/commit/ec1a9a959c8d312f4ffb27d4cfe34028da200a61) · [compare v1.70.5...v1.70.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.5...v1.70.6)

### Added

- feat: the two built-in roles seed a tier-1 operating contract ([`f68b6a9`](https://github.com/JLRoper/agent-worktree-gui/commit/f68b6a90ac97269ef002db0ee08a4e50bae92e89))

### Docs & tests

- docs: render the changelog - 475 releases ([`59cda08`](https://github.com/JLRoper/agent-worktree-gui/commit/59cda086d3e2eb6f5b794ab50eff4309a898667c))
- docs: stage two writes both role prompts and consolidates Assistant #1 to twelve ([`0d6e181`](https://github.com/JLRoper/agent-worktree-gui/commit/0d6e181a044188751f8cef6ccd2198dd64b65172))

### Other

- chore: 1.70.6 - the version this landing carries ([`ec1a9a9`](https://github.com/JLRoper/agent-worktree-gui/commit/ec1a9a959c8d312f4ffb27d4cfe34028da200a61))

## v1.70.5 — 2026-11-09 · 2 commits

[`5be8c3c`](https://github.com/JLRoper/agent-worktree-gui/commit/5be8c3c27b6a1f2c6aa9232486aec10d7c056fd0) · [compare v1.70.3...v1.70.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.3...v1.70.5)

### Fixed

- fix: a CHARTER line lands in the charter of the assistant that wrote it ([`2cb1078`](https://github.com/JLRoper/agent-worktree-gui/commit/2cb10784e5f43e9f84efec23f589efe6e99a4270))

### Other

- chore: 1.70.5 - the version this landing carries ([`5be8c3c`](https://github.com/JLRoper/agent-worktree-gui/commit/5be8c3c27b6a1f2c6aa9232486aec10d7c056fd0))

## v1.70.3 — 2026-11-09 · 1 commit

[`a2c8eb8`](https://github.com/JLRoper/agent-worktree-gui/commit/a2c8eb8c8363724ee98821e61272e6c9d52fb5d7) · [compare v1.70.2...v1.70.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.2...v1.70.3)

### Docs & tests

- docs: correct the persistence claim in the panel overview ([`a2c8eb8`](https://github.com/JLRoper/agent-worktree-gui/commit/a2c8eb8c8363724ee98821e61272e6c9d52fb5d7))

## v1.70.2 — 2026-11-09 · 2 commits

[`9fbe8ee`](https://github.com/JLRoper/agent-worktree-gui/commit/9fbe8ee28be2e24360036885b9fabd507038c50b) · [compare v1.70.1...v1.70.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.1...v1.70.2)

### Docs & tests

- docs: render the changelog - 472 releases ([`422b45f`](https://github.com/JLRoper/agent-worktree-gui/commit/422b45fce2bb789387b9d2aa9802a14f001af84e))
- docs: one page for the panel's vocabulary and file layout ([`9fbe8ee`](https://github.com/JLRoper/agent-worktree-gui/commit/9fbe8ee28be2e24360036885b9fabd507038c50b))

## v1.70.1 — 2026-11-09 · 3 commits

[`2e21ff2`](https://github.com/JLRoper/agent-worktree-gui/commit/2e21ff2700a370eb1a3124e12eca9b695566d9af) · [compare v1.70.0...v1.70.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.70.0...v1.70.1)

### Added

- feat: a queue edit can name the run, so a filed row reads its own run ([`2e21ff2`](https://github.com/JLRoper/agent-worktree-gui/commit/2e21ff2700a370eb1a3124e12eca9b695566d9af))

### Docs & tests

- test: the driver fixture names its tree relatively, so the path gate passes ([`85bdb0b`](https://github.com/JLRoper/agent-worktree-gui/commit/85bdb0b574ca6b5f9442fd900e03c1220f165ae9))
- docs: render the changelog - 471 releases ([`9b672cf`](https://github.com/JLRoper/agent-worktree-gui/commit/9b672cfd7260653524c5de5b28b72b8c590ace0a))

## v1.70.0 — 2026-11-08 · 2 commits

[`971144f`](https://github.com/JLRoper/agent-worktree-gui/commit/971144f5dd5150bb4637009d933ea5117ef14176) · [compare v1.69.1...v1.70.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.69.1...v1.70.0)

### Added

- feat: one tree per pipeline stage, all cut from the round's frozen parent ([`971144f`](https://github.com/JLRoper/agent-worktree-gui/commit/971144f5dd5150bb4637009d933ea5117ef14176))

### Docs & tests

- docs: render the changelog - 470 releases ([`10a83c2`](https://github.com/JLRoper/agent-worktree-gui/commit/10a83c2b226af9ac749800258fc4c103002e26a2))

## v1.69.1 — 2026-11-08 · 3 commits

[`aa92d63`](https://github.com/JLRoper/agent-worktree-gui/commit/aa92d63288e40516359d9724134a1e6b051da0ee) · [compare v1.69.0...v1.69.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.69.0...v1.69.1)

### Fixed

- fix: the cut's end asks for the stage, and the 3 m 04.5 s is accounted for ([`4fd3941`](https://github.com/JLRoper/agent-worktree-gui/commit/4fd3941f2cb9c3dfb65736e777feccd0c4e0385a))

### Docs & tests

- docs: render the changelog - 469 releases ([`30d872e`](https://github.com/JLRoper/agent-worktree-gui/commit/30d872e32b403b7654cf17e55ea0db4ae7d4ca77))

### Other

- chore: 1.69.1 - the version this landing carries ([`aa92d63`](https://github.com/JLRoper/agent-worktree-gui/commit/aa92d63288e40516359d9724134a1e6b051da0ee))

## v1.69.0 — 2026-11-08 · 3 commits

[`061cda4`](https://github.com/JLRoper/agent-worktree-gui/commit/061cda4b275a557bb34f31fcfa0fbcd00aed9b52) · [compare v1.68.0...v1.69.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.68.0...v1.69.0)

### Added

- feat: a cap park wakes the reader with one line ([`bcfce1e`](https://github.com/JLRoper/agent-worktree-gui/commit/bcfce1e6bb874e2cf555cf853ca19ceaa3a87ef2))

### Docs & tests

- docs: render the changelog - 468 releases ([`6413ced`](https://github.com/JLRoper/agent-worktree-gui/commit/6413ced8bd42af696900b231d9682538a7560550))

### Other

- chore: 1.69.0 - the version this landing carries ([`061cda4`](https://github.com/JLRoper/agent-worktree-gui/commit/061cda4b275a557bb34f31fcfa0fbcd00aed9b52))

## v1.68.0 — 2026-11-08 · 3 commits

[`4a77988`](https://github.com/JLRoper/agent-worktree-gui/commit/4a779884bd4cee2fbef104e6d84acd385d438660) · [compare v1.67.11...v1.68.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.11...v1.68.0)

### Added

- feat: a row can be filed onto a stage in one write ([`0996bc0`](https://github.com/JLRoper/agent-worktree-gui/commit/0996bc07669a0c82ec79cd2bc7121db5c93ec50e))

### Docs & tests

- docs: render the changelog - 467 releases ([`b5a2313`](https://github.com/JLRoper/agent-worktree-gui/commit/b5a2313bb7eae7bfad908dd4f8b7f17374c1957d))

### Other

- chore: 1.68.0 - the version this landing carries ([`4a77988`](https://github.com/JLRoper/agent-worktree-gui/commit/4a779884bd4cee2fbef104e6d84acd385d438660))

## v1.67.11 — 2026-11-08 · 3 commits

[`307a8c0`](https://github.com/JLRoper/agent-worktree-gui/commit/307a8c0e1131e327b0f86699fbd3ecfd4edae28c) · [compare v1.67.10...v1.67.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.10...v1.67.11)

### Added

- feat: a pipeline row has its own clock, read from createdAt ([`6e5f719`](https://github.com/JLRoper/agent-worktree-gui/commit/6e5f719476534a5cf162bdeacfef4a198579fd6c))

### Docs & tests

- docs: render the changelog - 466 releases ([`2c8f132`](https://github.com/JLRoper/agent-worktree-gui/commit/2c8f1329ebfc53e24c465e61f7afe647f0ecc9ba))

### Other

- chore: 1.67.11 - the version this landing carries ([`307a8c0`](https://github.com/JLRoper/agent-worktree-gui/commit/307a8c0e1131e327b0f86699fbd3ecfd4edae28c))

## v1.67.10 — 2026-11-08 · 3 commits

[`254599d`](https://github.com/JLRoper/agent-worktree-gui/commit/254599dc6baf3ab3d975f42ce6caa0a00af5f29c) · [compare v1.67.9...v1.67.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.9...v1.67.10)

### Fixed

- fix: the brief's own word budget governs, and the panel adds no ceiling ([`8895767`](https://github.com/JLRoper/agent-worktree-gui/commit/8895767a9401ea0aff4d80fc13f4c0bdc4da79b0))

### Docs & tests

- docs: render the changelog - 465 releases ([`230ca94`](https://github.com/JLRoper/agent-worktree-gui/commit/230ca94a0626b3806bab1e9dd512ed5040c1e0fe))

### Other

- chore: 1.67.10 - the version this landing carries ([`254599d`](https://github.com/JLRoper/agent-worktree-gui/commit/254599dc6baf3ab3d975f42ce6caa0a00af5f29c))

## v1.67.9 — 2026-11-08 · 3 commits

[`4f16074`](https://github.com/JLRoper/agent-worktree-gui/commit/4f16074a13490e1cea4668c46d4fd33375a7a264) · [compare v1.67.8...v1.67.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.8...v1.67.9)

### Fixed

- fix: a stage's artifact path is visit-scoped, and its prompt names the file ([`1511cac`](https://github.com/JLRoper/agent-worktree-gui/commit/1511cacf75320c02cc58b52c7834e51fd7b0be94))

### Docs & tests

- docs: render the changelog - 464 releases ([`c3dd589`](https://github.com/JLRoper/agent-worktree-gui/commit/c3dd589ca971859f1ae333f36784d682d8ad8174))

### Other

- chore: 1.67.9 - the version this landing carries ([`4f16074`](https://github.com/JLRoper/agent-worktree-gui/commit/4f16074a13490e1cea4668c46d4fd33375a7a264))

## v1.67.8 — 2026-11-08 · 3 commits

[`f1e69c9`](https://github.com/JLRoper/agent-worktree-gui/commit/f1e69c90a64d608a2cb3c83d4916839866bb7353) · [compare v1.67.7...v1.67.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.7...v1.67.8)

### Fixed

- fix: every shipped stage states what its artifact is ([`9766574`](https://github.com/JLRoper/agent-worktree-gui/commit/97665746dfe4cd81b3420b55f2937021836e0ef4))

### Docs & tests

- docs: render the changelog - 463 releases ([`d42553b`](https://github.com/JLRoper/agent-worktree-gui/commit/d42553b20c4f1d3d73948bbab562a63dbf61ec61))

### Other

- chore: 1.67.8 - the version this landing carries ([`f1e69c9`](https://github.com/JLRoper/agent-worktree-gui/commit/f1e69c90a64d608a2cb3c83d4916839866bb7353))

## v1.67.7 — 2026-11-08 · 2 commits

[`dc005ff`](https://github.com/JLRoper/agent-worktree-gui/commit/dc005ff79bf7d37db73471358ed6d833c36ccdec) · [compare v1.67.6...v1.67.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.6...v1.67.7)

### Docs & tests

- docs: render the changelog - 462 releases ([`6c24f68`](https://github.com/JLRoper/agent-worktree-gui/commit/6c24f6890364591252d2b1439583daf505ddad3f))
- docs: the dossier names the right draft commit in item 1 ([`dc005ff`](https://github.com/JLRoper/agent-worktree-gui/commit/dc005ff79bf7d37db73471358ed6d833c36ccdec))

## v1.67.6 — 2026-11-08 · 2 commits

[`38e441f`](https://github.com/JLRoper/agent-worktree-gui/commit/38e441fb8f2e6f9baa5f9b2171779d31b6ff69a6) · [compare v1.67.5...v1.67.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.5...v1.67.6)

### Docs & tests

- docs: render the changelog - 461 releases ([`3ce65e5`](https://github.com/JLRoper/agent-worktree-gui/commit/3ce65e584624ad5c0a8d1bb525ed88f27b40e83f))
- docs: the round-7 dossier - the eight next steps, the two prompts as sent, the draft ([`38e441f`](https://github.com/JLRoper/agent-worktree-gui/commit/38e441fb8f2e6f9baa5f9b2171779d31b6ff69a6))

## v1.67.5 — 2026-11-08 · 3 commits

[`b6e5dfa`](https://github.com/JLRoper/agent-worktree-gui/commit/b6e5dfa8a558ca94c09aab50e67999506f1b7622) · [compare v1.67.4...v1.67.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.4...v1.67.5)

### Fixed

- fix: a manual park is not open work for the queue-idle sweep ([`b6e5dfa`](https://github.com/JLRoper/agent-worktree-gui/commit/b6e5dfa8a558ca94c09aab50e67999506f1b7622))

### Docs & tests

- docs: name the round's artifacts by the row's tree, not a drive path ([`893df56`](https://github.com/JLRoper/agent-worktree-gui/commit/893df56d1310e9d29e5d65a9973d79192a4b54c9))
- docs: render the changelog - 460 releases ([`dcaaae7`](https://github.com/JLRoper/agent-worktree-gui/commit/dcaaae7705186ab7c1d174a5dd575038c271adb8))

## v1.67.4 — 2026-11-08 · 3 commits

[`d53a9aa`](https://github.com/JLRoper/agent-worktree-gui/commit/d53a9aa6efcac2f59eac0a1ecbc009e6d25f1477) · [compare v1.67.3...v1.67.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.3...v1.67.4)

### Docs & tests

- docs: render the changelog - 459 releases ([`b98f6b0`](https://github.com/JLRoper/agent-worktree-gui/commit/b98f6b0939d7082218b26dbb46cce144be1006bc))
- docs: the round-7 review, the four fixes measured before and after ([`4127832`](https://github.com/JLRoper/agent-worktree-gui/commit/4127832e9ed469eb9c2eba5de629bd0ebd38faea))

### Other

- chore: 1.67.4 - the version this landing carries ([`d53a9aa`](https://github.com/JLRoper/agent-worktree-gui/commit/d53a9aa6efcac2f59eac0a1ecbc009e6d25f1477))

## v1.67.3 — 2026-11-08 · 3 commits

[`f388e13`](https://github.com/JLRoper/agent-worktree-gui/commit/f388e13238fdca7615a2c3e56cc827d45256c4e2) · [compare v1.67.2...v1.67.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.2...v1.67.3)

### Fixed

- fix: a stage lands by its artifact, settles on its run's end, and can end its loop on a verdict ([`1189cb1`](https://github.com/JLRoper/agent-worktree-gui/commit/1189cb1df20be8392e8fe29f8b7442d9792df581))

### Docs & tests

- docs: the round-6 review, and the landing report that answers its four defects ([`4eb7035`](https://github.com/JLRoper/agent-worktree-gui/commit/4eb703508ffae1a83c25d30b0eb0e7a860dc5127))

### Other

- chore: 1.67.3 - the version this landing carries ([`f388e13`](https://github.com/JLRoper/agent-worktree-gui/commit/f388e13238fdca7615a2c3e56cc827d45256c4e2))

## v1.67.2 — 2026-11-08 · 3 commits

[`b17a354`](https://github.com/JLRoper/agent-worktree-gui/commit/b17a354e407e49151665b6c04e8b2a776ada3162) · [compare v1.67.1...v1.67.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.1...v1.67.2)

### Changed

- refactor: the settings prefix moves into routes/settings.js, mounted from the prefix table ([`0bc8741`](https://github.com/JLRoper/agent-worktree-gui/commit/0bc8741ffb7a50d95800ec1e1b0a6c41c2ec554d))

### Docs & tests

- docs: render the changelog - 457 releases ([`6773622`](https://github.com/JLRoper/agent-worktree-gui/commit/67736227f0fcf066f8a79018bacb028f223f0d8b))

### Other

- chore: 1.67.2 - the version this landing carries ([`b17a354`](https://github.com/JLRoper/agent-worktree-gui/commit/b17a354e407e49151665b6c04e8b2a776ada3162))

## v1.67.1 — 2026-11-08 · 3 commits

[`f4664de`](https://github.com/JLRoper/agent-worktree-gui/commit/f4664deee1f0a0ccda2c406b2cf67a522bf78999) · [compare v1.67.0...v1.67.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.67.0...v1.67.1)

### Fixed

- fix: the order test pins the four-step landing the prompt now states ([`e73cf10`](https://github.com/JLRoper/agent-worktree-gui/commit/e73cf10f810a4054cd5b908567ca8f1b802222dc))

### Docs & tests

- docs: render the changelog - 456 releases ([`a5c2924`](https://github.com/JLRoper/agent-worktree-gui/commit/a5c2924b67190fd33517d247e13c20bc8f7428fa))

### Other

- chore: 1.67.1 - the version this landing carries ([`f4664de`](https://github.com/JLRoper/agent-worktree-gui/commit/f4664deee1f0a0ccda2c406b2cf67a522bf78999))

## v1.67.0 — 2026-11-08 · 3 commits

[`3bcbcf8`](https://github.com/JLRoper/agent-worktree-gui/commit/3bcbcf81592acef13efe3272d5f4c02eac4d7a04) · [compare v1.66.13...v1.67.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.13...v1.67.0)

### Added

- feat: the assistant pane's frame is one panel-wide setting, and the old values are adopted ([`98fca28`](https://github.com/JLRoper/agent-worktree-gui/commit/98fca28a15581724f47422553f45ff5129f82637))

### Docs & tests

- docs: render the changelog - 455 releases ([`716e72b`](https://github.com/JLRoper/agent-worktree-gui/commit/716e72b718ad3b1357775bd296511343b744cac1))

### Other

- chore: 1.67.0 - the version this landing carries ([`3bcbcf8`](https://github.com/JLRoper/agent-worktree-gui/commit/3bcbcf81592acef13efe3272d5f4c02eac4d7a04))

## v1.66.13 — 2026-11-08 · 3 commits

[`e94fc2f`](https://github.com/JLRoper/agent-worktree-gui/commit/e94fc2fb3cb8aabc5974bd910802f346b8afb116) · [compare v1.66.12...v1.66.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.12...v1.66.13)

### Fixed

- fix: a landing moves its own release tag onto the merged commit ([`c0a975e`](https://github.com/JLRoper/agent-worktree-gui/commit/c0a975e9c6b4286733a2003a31ee9d833990753d))

### Docs & tests

- docs: render the changelog - 454 releases ([`91fc4ae`](https://github.com/JLRoper/agent-worktree-gui/commit/91fc4ae508763a9c8822c1861995fe6b0775c6bd))

### Other

- chore: 1.66.13 - the version this landing carries ([`e94fc2f`](https://github.com/JLRoper/agent-worktree-gui/commit/e94fc2fb3cb8aabc5974bd910802f346b8afb116))

## v1.66.12 — 2026-11-08 · 2 commits

[`a8cbe29`](https://github.com/JLRoper/agent-worktree-gui/commit/a8cbe291cfadc36584aea1a5d594c092eed4b6c5) · [compare v1.66.11...v1.66.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.11...v1.66.12)

### Added

- feat: a pipeline bench — four tiny documents, one real task each ([`dc933c6`](https://github.com/JLRoper/agent-worktree-gui/commit/dc933c680b89068fc4bcf513c86f57a157a3a4a7))

### Other

- chore: 1.66.12 - the version this landing carries ([`a8cbe29`](https://github.com/JLRoper/agent-worktree-gui/commit/a8cbe291cfadc36584aea1a5d594c092eed4b6c5))

## v1.66.11 — 2026-11-08 · 2 commits

[`c6d1c20`](https://github.com/JLRoper/agent-worktree-gui/commit/c6d1c20e8f5c91ecd0c9312359145c1e9c023f95) · [compare v1.66.8...v1.66.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.8...v1.66.11)

### Fixed

- fix: stop land.mjs writing long dashes into the render commit ([`c6d1c20`](https://github.com/JLRoper/agent-worktree-gui/commit/c6d1c20e8f5c91ecd0c9312359145c1e9c023f95))

### Docs & tests

- docs: render the changelog — 452 releases ([`985a84b`](https://github.com/JLRoper/agent-worktree-gui/commit/985a84b8881d84c75654f41b6ceda8e96f6b3458))

## v1.66.8 — 2026-11-08 · 6 commits

[`066b2f7`](https://github.com/JLRoper/agent-worktree-gui/commit/066b2f700494ba8c7f10b0ef06b62556da07a2f0) · [compare v1.66.7...v1.66.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.7...v1.66.8)

### Docs & tests

- docs: record the 1.66.1 routes cut baseline ([`26b72be`](https://github.com/JLRoper/agent-worktree-gui/commit/26b72be5668cc791152683f449b68ac379950d6c))
- docs: update the routes cut baseline after the 1.66.2 pull and restart ([`235c3dc`](https://github.com/JLRoper/agent-worktree-gui/commit/235c3dc819e5148ea0557ede3357ce429fa7312a))
- docs: name the panel's paths relatively so the push gate passes ([`5b3bc14`](https://github.com/JLRoper/agent-worktree-gui/commit/5b3bc14fd15fe5d778f5ac0900835f1d345f283f))
- docs: note the panel's pid churn in the baseline record ([`cb83042`](https://github.com/JLRoper/agent-worktree-gui/commit/cb83042bfe2701eadd713a790f9ff44259ca8d21))
- docs: drop the brittle version number from the landing note ([`1f0cef2`](https://github.com/JLRoper/agent-worktree-gui/commit/1f0cef2b0934e6e96270291bb2332e7464a04a11))

### Other

- chore: 1.66.8 - the version this landing carries ([`066b2f7`](https://github.com/JLRoper/agent-worktree-gui/commit/066b2f700494ba8c7f10b0ef06b62556da07a2f0))

## v1.66.7 — 2026-11-08 · 2 commits

[`184f3ce`](https://github.com/JLRoper/agent-worktree-gui/commit/184f3ce39411f5f7bd335eecced46d576986abba) · [compare v1.66.6...v1.66.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.6...v1.66.7)

### Docs & tests

- docs: render the changelog — 450 releases ([`f2ef137`](https://github.com/JLRoper/agent-worktree-gui/commit/f2ef137d83510fde617b9c432c855aaf794205b7))
- docs: the module map at 1.66.6, with the route cuts and the scaffolding landed ([`184f3ce`](https://github.com/JLRoper/agent-worktree-gui/commit/184f3ce39411f5f7bd335eecced46d576986abba))

## v1.66.6 — 2026-11-08 · 7 commits

[`d11bb9b`](https://github.com/JLRoper/agent-worktree-gui/commit/d11bb9bf01a69995c30ce87ddca6dd35e1b87f9f) · [compare v1.66.4...v1.66.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.4...v1.66.6)

### Fixed

- fix: a live pipeline bundle's ambiguous gates are repaired, not replaced ([`e405c6e`](https://github.com/JLRoper/agent-worktree-gui/commit/e405c6e9d60e2d372278d6fe330547408645c511))

### Docs & tests

- docs: render the changelog — 449 releases ([`2274aa0`](https://github.com/JLRoper/agent-worktree-gui/commit/2274aa01e30eb041199f806476e1a1c58a34f50f))
- test: the bundle repair copies the seed's routes, refuses a guess, and keeps the guard ([`3f94e3b`](https://github.com/JLRoper/agent-worktree-gui/commit/3f94e3bdde2ec73e195d2c85789ba1665e187f5f))
- test: the catalogue gate reads the eleven-pipeline seed and the empty ladder ([`139d11c`](https://github.com/JLRoper/agent-worktree-gui/commit/139d11c6ec2630d34640ce391910323e72ccf891))
- test: the walk reads the bundle it is pointed at, and probe-fix settles on its own verdict ([`37f9606`](https://github.com/JLRoper/agent-worktree-gui/commit/37f9606dc4da7887b3c03b05ffb28e9fe811bc38))
- docs: where the pipeline stores are, and the repair that made the tab list four ([`e64aad3`](https://github.com/JLRoper/agent-worktree-gui/commit/e64aad3cc456503ff7e51a0db12d06d70f4970fb))

### Other

- chore: 1.66.6 - the version this landing carries ([`d11bb9b`](https://github.com/JLRoper/agent-worktree-gui/commit/d11bb9bf01a69995c30ce87ddca6dd35e1b87f9f))

## v1.66.4 — 2026-11-08 · 3 commits

[`fd69433`](https://github.com/JLRoper/agent-worktree-gui/commit/fd69433770b19658c27805a14b49656ce0eda21b) · [compare v1.66.2...v1.66.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.2...v1.66.4)

### Fixed

- fix: a moved rule arrives whole, and a prompt may absorb no rule ([`a525b17`](https://github.com/JLRoper/agent-worktree-gui/commit/a525b17a673401d34e1264dfc2426e632a7b5b30))

### Docs & tests

- docs: render the changelog — 448 releases ([`499aa48`](https://github.com/JLRoper/agent-worktree-gui/commit/499aa482823eb737a04cf850df533c612b3e51ba))
- docs: the consolidation pass on Assistant #2 and #3, and what it proved ([`fd69433`](https://github.com/JLRoper/agent-worktree-gui/commit/fd69433770b19658c27805a14b49656ce0eda21b))

## v1.66.2 — 2026-11-08 · 1 commit

[`04c1b98`](https://github.com/JLRoper/agent-worktree-gui/commit/04c1b98c5fe5884389cc7b6409444de2ea615dab) · [compare v1.66.1...v1.66.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.1...v1.66.2)

### Added

- feat: consolidation is the assistant's job, under the reader's grant ([`04c1b98`](https://github.com/JLRoper/agent-worktree-gui/commit/04c1b98c5fe5884389cc7b6409444de2ea615dab))

## v1.66.1 — 2026-11-08 · 3 commits

[`49982c1`](https://github.com/JLRoper/agent-worktree-gui/commit/49982c19337c29fe68a21e5a413f7ea2d98ede64) · [compare v1.66.0...v1.66.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.66.0...v1.66.1)

### Changed

- refactor: the pipelines prefix moves into routes/pipelines.js, mounted from the prefix table ([`45a34b7`](https://github.com/JLRoper/agent-worktree-gui/commit/45a34b7686b23a797a81d3c30943fdffc76f9444))

### Docs & tests

- docs: render the changelog — 446 releases ([`8beb3d0`](https://github.com/JLRoper/agent-worktree-gui/commit/8beb3d00173afd1f7007d9f8cf4c88bb702129dc))

### Other

- chore: 1.66.1 - the version this landing carries ([`49982c1`](https://github.com/JLRoper/agent-worktree-gui/commit/49982c19337c29fe68a21e5a413f7ea2d98ede64))

## v1.66.0 — 2026-11-08 · 2 commits

[`888cdc3`](https://github.com/JLRoper/agent-worktree-gui/commit/888cdc39b8d83d49f8ce5ad1698d07ca20425e25) · [compare v1.65.9...v1.66.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.9...v1.66.0)

### Added

- feat: a landing finishes its own changelog in one command ([`fbb61bf`](https://github.com/JLRoper/agent-worktree-gui/commit/fbb61bf5ab7841c4b486981e3bf968c2c9f0fd48))

### Other

- chore: 1.66.0 — the version this landing carries ([`888cdc3`](https://github.com/JLRoper/agent-worktree-gui/commit/888cdc39b8d83d49f8ce5ad1698d07ca20425e25))

## v1.65.9 — 2026-11-08 · 2 commits

[`2dc9311`](https://github.com/JLRoper/agent-worktree-gui/commit/2dc93115c38b9de3f1f858f838f4d3e96c582c17) · [compare v1.65.7...v1.65.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.7...v1.65.9)

### Fixed

- fix: the panel's type utilities leave chart.css, so nothing outside it resizes ([`0c5cead`](https://github.com/JLRoper/agent-worktree-gui/commit/0c5cead5cc29740a7238321e247b944f53168cf0))

### Other

- chore: 1.65.9 - the version this landing carries ([`2dc9311`](https://github.com/JLRoper/agent-worktree-gui/commit/2dc93115c38b9de3f1f858f838f4d3e96c582c17))

## v1.65.7 — 2026-11-08 · 3 commits

[`bd27dc4`](https://github.com/JLRoper/agent-worktree-gui/commit/bd27dc4919d6fe8e7abe88fc6e04854e81d1dc11) · [compare v1.65.6...v1.65.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.6...v1.65.7)

### Fixed

- fix: the jobs clear refusal says its sentence with a plain hyphen ([`ed40e69`](https://github.com/JLRoper/agent-worktree-gui/commit/ed40e69b9e4223a2937bbb7b492705749a6bfe40))

### Docs & tests

- docs: render the changelog - 443 releases ([`77fa885`](https://github.com/JLRoper/agent-worktree-gui/commit/77fa8854d384c7587624f3b0a5f28b060bdda1e6))

### Other

- chore: 1.65.7 - the version this landing carries ([`bd27dc4`](https://github.com/JLRoper/agent-worktree-gui/commit/bd27dc4919d6fe8e7abe88fc6e04854e81d1dc11))

## v1.65.6 — 2026-11-08 · 2 commits

[`e297738`](https://github.com/JLRoper/agent-worktree-gui/commit/e297738fc64648ef9c28c0d0b1f1da93d97a79e4) · [compare v1.65.5...v1.65.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.5...v1.65.6)

### Changed

- refactor: the jobs prefix moves into routes/jobs.js, mounted from the prefix table ([`e400b01`](https://github.com/JLRoper/agent-worktree-gui/commit/e400b01609f00925c6b165e605684b7a62aa8e6e))

### Other

- chore: 1.65.6 - the version this landing carries ([`e297738`](https://github.com/JLRoper/agent-worktree-gui/commit/e297738fc64648ef9c28c0d0b1f1da93d97a79e4))

## v1.65.5 — 2026-11-08 · 1 commit

[`189bb3f`](https://github.com/JLRoper/agent-worktree-gui/commit/189bb3f95083263227d5b52e8b30d64bf2239d48) · [compare v1.65.3...v1.65.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.3...v1.65.5)

### Fixed

- fix: a steer press greys its box and button until the gateway answers ([`189bb3f`](https://github.com/JLRoper/agent-worktree-gui/commit/189bb3f95083263227d5b52e8b30d64bf2239d48))

## v1.65.3 — 2026-11-08 · 3 commits

[`2a6eeb3`](https://github.com/JLRoper/agent-worktree-gui/commit/2a6eeb3cb1e0b745846475401b61d14bf34a644a) · [compare v1.65.1...v1.65.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.1...v1.65.3)

### Added

- feat: a message turn names its sender in a purple chip on the head ([`2a6eeb3`](https://github.com/JLRoper/agent-worktree-gui/commit/2a6eeb3cb1e0b745846475401b61d14bf34a644a))

### Fixed

- fix: the version tool writes an ASCII hyphen in its bump subject ([`fb5a9c1`](https://github.com/JLRoper/agent-worktree-gui/commit/fb5a9c1735ccc116d0ec8afa83c8442e6d67f44d))

### Docs & tests

- docs: render the changelog - 440 releases ([`9b5b88f`](https://github.com/JLRoper/agent-worktree-gui/commit/9b5b88fa040500d326bb4b1b27a7a5eafc3ff1dd))

## v1.65.1 — 2026-11-08 · 2 commits

[`c5ec2cf`](https://github.com/JLRoper/agent-worktree-gui/commit/c5ec2cf14fd9f91dce4580183b2f76b29d0f6224) · [compare v1.65.0...v1.65.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.65.0...v1.65.1)

### Changed

- refactor: the state read moves into routes/state.js, mounted from the prefix table ([`cab6b08`](https://github.com/JLRoper/agent-worktree-gui/commit/cab6b08e0bb9f2773712564f99e34dc25b80665b))

### Other

- chore: 1.65.1 — the version this landing carries ([`c5ec2cf`](https://github.com/JLRoper/agent-worktree-gui/commit/c5ec2cf14fd9f91dce4580183b2f76b29d0f6224))

## v1.65.0 — 2026-11-08 · 3 commits

[`7cadccc`](https://github.com/JLRoper/agent-worktree-gui/commit/7cadccc996e1b106896eccd5bf24db8b8d6d03ca) · [compare v1.60.6...v1.65.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.6...v1.65.0)

### Added

- feat: a queue row names the run that is doing it, not only a thread ([`fdb4ff7`](https://github.com/JLRoper/agent-worktree-gui/commit/fdb4ff7a0af02bddbf94813357536566ab8bc9fd))

### Docs & tests

- docs: render the changelog — 438 releases ([`cfade1e`](https://github.com/JLRoper/agent-worktree-gui/commit/cfade1ec94bce54b11492d703c91d021d2971e82))

### Other

- chore: 1.65.0 — the version this landing carries ([`7cadccc`](https://github.com/JLRoper/agent-worktree-gui/commit/7cadccc996e1b106896eccd5bf24db8b8d6d03ca))

## v1.60.6 — 2026-11-08 · 1 commit

[`0a5fe60`](https://github.com/JLRoper/agent-worktree-gui/commit/0a5fe6041d068a5ad7c8e376dd3b6c89f96ecc7b) · [compare v1.60.5...v1.60.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.5...v1.60.6)

### Changed

- refactor: the worktree chart's rules move out of style.css into chart.css ([`0a5fe60`](https://github.com/JLRoper/agent-worktree-gui/commit/0a5fe6041d068a5ad7c8e376dd3b6c89f96ecc7b))

## v1.60.5 — 2026-11-08 · 2 commits

[`db94cca`](https://github.com/JLRoper/agent-worktree-gui/commit/db94cca90f0272845e8c3b79d23b1ff655afa005) · [compare v1.60.4...v1.60.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.4...v1.60.5)

### Docs & tests

- docs: render the changelog — 436 releases ([`8c7b8c8`](https://github.com/JLRoper/agent-worktree-gui/commit/8c7b8c84ace1ab0e8cfa6ed4316bb913465e004f))
- docs: the five prompt tiers and the twelve-kilobyte contract ([`db94cca`](https://github.com/JLRoper/agent-worktree-gui/commit/db94cca90f0272845e8c3b79d23b1ff655afa005))

## v1.60.4 — 2026-11-08 · 2 commits

[`4a982b0`](https://github.com/JLRoper/agent-worktree-gui/commit/4a982b08f15ec064d884553efa60eb0469abf4a1) · [compare v1.60.3...v1.60.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.3...v1.60.4)

### Fixed

- fix: retire the agent-manager role id, and refuse a role delete while an assistant names it ([`4a982b0`](https://github.com/JLRoper/agent-worktree-gui/commit/4a982b08f15ec064d884553efa60eb0469abf4a1))

### Docs & tests

- docs: render the changelog - v1.60.0, v1.60.1, v1.60.2, v1.60.3 ([`7bc87bf`](https://github.com/JLRoper/agent-worktree-gui/commit/7bc87bf45b267a67bd71b5c72562158d7c63c615))

## v1.60.3 — 2026-11-08 · 2 commits

[`e3a047f`](https://github.com/JLRoper/agent-worktree-gui/commit/e3a047f99ebe7a28ff90bea57f55ede7b7838aa1) · [compare v1.60.2...v1.60.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.2...v1.60.3)

### Fixed

- fix: the briefing shows the reader's standing rules first ([`2623e8c`](https://github.com/JLRoper/agent-worktree-gui/commit/2623e8cbbd1f1a38178f83d4efa36201cd0fdc1f))

### Other

- chore: 1.60.3 — the version this landing carries ([`e3a047f`](https://github.com/JLRoper/agent-worktree-gui/commit/e3a047f99ebe7a28ff90bea57f55ede7b7838aa1))

## v1.60.2 — 2026-11-08 · 2 commits

[`d8833cd`](https://github.com/JLRoper/agent-worktree-gui/commit/d8833cd65c61096ad66700246e575f1446ce4448) · [compare v1.60.1...v1.60.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.1...v1.60.2)

### Changed

- refactor: the board's shared scaffolding moves out of public/app.js ([`f49e379`](https://github.com/JLRoper/agent-worktree-gui/commit/f49e37971c85d04c7dee8decc010f525aeaf5336))

### Other

- chore: 1.60.2 — the version this landing carries ([`d8833cd`](https://github.com/JLRoper/agent-worktree-gui/commit/d8833cd65c61096ad66700246e575f1446ce4448))

## v1.60.1 — 2026-11-08 · 2 commits

[`d1a9165`](https://github.com/JLRoper/agent-worktree-gui/commit/d1a9165d555c6e7cfeb60239f54df6fa11e405d2) · [compare v1.60.0...v1.60.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.60.0...v1.60.1)

### Fixed

- fix: the next read cell is the figure alone, the sentence moves to its tooltip ([`119f540`](https://github.com/JLRoper/agent-worktree-gui/commit/119f540797351c3e6b5cba1280386d8fe029535e))

### Other

- chore: 1.60.1 — the version this landing carries ([`d1a9165`](https://github.com/JLRoper/agent-worktree-gui/commit/d1a9165d555c6e7cfeb60239f54df6fa11e405d2))

## v1.60.0 — 2026-11-08 · 3 commits

[`4fbbb20`](https://github.com/JLRoper/agent-worktree-gui/commit/4fbbb20f6ab958e20a01afe7bf689045471e52fa) · [compare v1.59.3...v1.60.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.59.3...v1.60.0)

### Docs & tests

- docs: render the changelog — 431 releases ([`4829d3c`](https://github.com/JLRoper/agent-worktree-gui/commit/4829d3cf753f0af7f81c8aec2f0543e812ffac6b))

### Other

- Let the Pipeline tab count and list the PDL bundle, and repair a refused one ([`7c5bfc5`](https://github.com/JLRoper/agent-worktree-gui/commit/7c5bfc5cb2d3da01ea8397b111f2b94a7c9f7689))
- chore: 1.60.0 — the version this landing carries ([`4fbbb20`](https://github.com/JLRoper/agent-worktree-gui/commit/4fbbb20f6ab958e20a01afe7bf689045471e52fa))

## v1.59.3 — 2026-11-08 · 2 commits

[`371deed`](https://github.com/JLRoper/agent-worktree-gui/commit/371deedf94efb979846812c6831d2f9929216dd1) · [compare v1.59.2...v1.59.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.59.2...v1.59.3)

### Added

- feat: the Role tab's top line is a Role group, not a bare select ([`371deed`](https://github.com/JLRoper/agent-worktree-gui/commit/371deedf94efb979846812c6831d2f9929216dd1))

### Docs & tests

- docs: render the changelog — 430 releases ([`fbd6951`](https://github.com/JLRoper/agent-worktree-gui/commit/fbd6951380eda39233a5694d8d189c87b5cf18fc))

## v1.59.2 — 2026-11-08 · 1 commit

[`b63c06b`](https://github.com/JLRoper/agent-worktree-gui/commit/b63c06b608b5676484fa3d0b3fa682f7df98be04) · [compare v1.59.1...v1.59.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.59.1...v1.59.2)

### Added

- feat: split the chart's Life / next read column into Life and Next read ([`b63c06b`](https://github.com/JLRoper/agent-worktree-gui/commit/b63c06b608b5676484fa3d0b3fa682f7df98be04))

## v1.59.1 — 2026-11-08 · 2 commits

[`e4cebdf`](https://github.com/JLRoper/agent-worktree-gui/commit/e4cebdfdd0d443ad34c3d4ec03373c679c5dc936) · [compare v1.59.0...v1.59.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.59.0...v1.59.1)

### Docs & tests

- docs: render the changelog - 428 releases ([`9e6c109`](https://github.com/JLRoper/agent-worktree-gui/commit/9e6c109f142ce270b777d6632979b5f535546e7f))
- docs: the module map at 11-08, with eight of the nine steps landed ([`e4cebdf`](https://github.com/JLRoper/agent-worktree-gui/commit/e4cebdfdd0d443ad34c3d4ec03373c679c5dc936))

## v1.59.0 — 2026-11-08 · 1 commit

[`7ebd11d`](https://github.com/JLRoper/agent-worktree-gui/commit/7ebd11de5dde2746cb4e8d23a88160cf170e0935) · [compare v1.58.3...v1.59.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.58.3...v1.59.0)

### Added

- feat: the Role tab edits a role, and a role's charter can be saved ([`7ebd11d`](https://github.com/JLRoper/agent-worktree-gui/commit/7ebd11de5dde2746cb4e8d23a88160cf170e0935))

## v1.58.3 — 2026-11-08 · 4 commits

[`f2c79be`](https://github.com/JLRoper/agent-worktree-gui/commit/f2c79be887fd4113448dee63e918fd8e594ee7cd) · [compare v1.58.2...v1.58.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.58.2...v1.58.3)

### Changed

- refactor: the job cards and their turns move out of public/app.js ([`e8d30d7`](https://github.com/JLRoper/agent-worktree-gui/commit/e8d30d731b1198ed494bd6499f1158c44777746f))

### Docs & tests

- docs: render the changelog — 426 releases ([`0c7e12e`](https://github.com/JLRoper/agent-worktree-gui/commit/0c7e12ec247514a112633edcc35ccaafc1aedbe1))
- test: four source-scan gates follow the card into render-jobs.js ([`da524ed`](https://github.com/JLRoper/agent-worktree-gui/commit/da524edd1556f7241793ae843abfe233d0fd2fb5))

### Other

- chore: 1.58.3 - the version this landing carries ([`f2c79be`](https://github.com/JLRoper/agent-worktree-gui/commit/f2c79be887fd4113448dee63e918fd8e594ee7cd))

## v1.58.2 — 2026-11-08 · 2 commits

[`6cd4dfd`](https://github.com/JLRoper/agent-worktree-gui/commit/6cd4dfd58e63d656dde5d6eba2258f36981e5b8b) · [compare v1.58.1...v1.58.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.58.1...v1.58.2)

### Fixed

- fix: the assistant cards stop drawing the thread's dim log ([`8bbd37e`](https://github.com/JLRoper/agent-worktree-gui/commit/8bbd37e47c4e0702409f0020485821248022427f))

### Other

- chore: 1.58.2 - the version this landing carries ([`6cd4dfd`](https://github.com/JLRoper/agent-worktree-gui/commit/6cd4dfd58e63d656dde5d6eba2258f36981e5b8b))

## v1.58.1 — 2026-11-08 · 7 commits

[`4046b75`](https://github.com/JLRoper/agent-worktree-gui/commit/4046b75b8fda4986f33d8d94aec19a6eec7ee7ba) · [compare v1.58.0...v1.58.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.58.0...v1.58.1)

### Fixed

- fix: a deleted assistant does not stay the float's last session ([`b1e456c`](https://github.com/JLRoper/agent-worktree-gui/commit/b1e456c87218a6461efd17906311e0e45099a486))

### Changed

- refactor: the board's projects, sections and rows move out of public/app.js ([`4046b75`](https://github.com/JLRoper/agent-worktree-gui/commit/4046b75b8fda4986f33d8d94aec19a6eec7ee7ba))

### Docs & tests

- test: a delete refuses by name, archives what it removes, and drops the roster row ([`5380711`](https://github.com/JLRoper/agent-worktree-gui/commit/5380711cca93baae55cf73f202998b0633e150b4))
- test: the delete route is mounted by the real server and a fresh read loses the record ([`2ed926e`](https://github.com/JLRoper/agent-worktree-gui/commit/2ed926ece501f70bfeabb175107560c1dad3e134))
- test: repair the gates a later landing left red on the base ([`0d283c4`](https://github.com/JLRoper/agent-worktree-gui/commit/0d283c48a011fdaa262ec682cf1b75242a7b3aeb))
- test: the delete row's archive fixture is a relative folder ([`edc9327`](https://github.com/JLRoper/agent-worktree-gui/commit/edc9327b4164fd0565e91e5d187038477a459d4f))
- test: three more source-scan gates follow the modules their blocks moved to ([`7294f36`](https://github.com/JLRoper/agent-worktree-gui/commit/7294f36819dcff07ce4662de5dd1bd0c185f1048))

## v1.58.0 — 2026-11-08 · 1 commit

[`8a834de`](https://github.com/JLRoper/agent-worktree-gui/commit/8a834de7b7108b27bef553b7e2fd454877d7cfeb) · [compare v1.57.21...v1.58.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.21...v1.58.0)

### Added

- feat: an assistant can be deleted from its own Settings, and its files are archived ([`8a834de`](https://github.com/JLRoper/agent-worktree-gui/commit/8a834de7b7108b27bef553b7e2fd454877d7cfeb))

## v1.57.21 — 2026-11-08 · 2 commits

[`2d81303`](https://github.com/JLRoper/agent-worktree-gui/commit/2d813034bf883418b497645b2dc4a23e1bc4e6b6) · [compare v1.57.20...v1.57.21](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.20...v1.57.21)

### Fixed

- fix: a queue with work in it is its own cadence, so an idle assistant is woken ([`e245813`](https://github.com/JLRoper/agent-worktree-gui/commit/e24581311101700f6fad07bdd43492e1830f523b))

### Other

- chore: 1.57.21 - the version this landing carries ([`2d81303`](https://github.com/JLRoper/agent-worktree-gui/commit/2d813034bf883418b497645b2dc4a23e1bc4e6b6))

## v1.57.20 — 2026-11-08 · 3 commits

[`6384f13`](https://github.com/JLRoper/agent-worktree-gui/commit/6384f13b65a9e33a924326c551b9c259c62b4ded) · [compare v1.57.18...v1.57.20](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.18...v1.57.20)

### Changed

- refactor: the settings appliers move out of public/app.js into public/settings.js ([`a0f8c20`](https://github.com/JLRoper/agent-worktree-gui/commit/a0f8c20090cb8fcf6b8b53f693af9d52272f333b))

### Docs & tests

- docs: render the changelog — 421 releases ([`cbfcb06`](https://github.com/JLRoper/agent-worktree-gui/commit/cbfcb0609a0bf522a4262ad49130e0169eeee348))

### Other

- chore: 1.57.20 - the version this landing carries ([`6384f13`](https://github.com/JLRoper/agent-worktree-gui/commit/6384f13b65a9e33a924326c551b9c259c62b4ded))

## v1.57.18 — 2026-11-08 · 3 commits

[`189d608`](https://github.com/JLRoper/agent-worktree-gui/commit/189d6083a97ecc489d2b9fad54e8a515ad0dc5a9) · [compare v1.57.17...v1.57.18](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.17...v1.57.18)

### Docs & tests

- docs: render the changelog — 420 releases ([`dcec30d`](https://github.com/JLRoper/agent-worktree-gui/commit/dcec30db2abe7d6dbfda6084fc2d13ac1613ba31))
- test: the pool-retire fixtures name no folder on this machine ([`5608451`](https://github.com/JLRoper/agent-worktree-gui/commit/5608451d4f45476c644374786de1a616f1125b6d))

### Other

- chore: 1.57.18 — the version this landing carries ([`189d608`](https://github.com/JLRoper/agent-worktree-gui/commit/189d6083a97ecc489d2b9fad54e8a515ad0dc5a9))

## v1.57.17 — 2026-11-08 · 1 commit

[`92cc05a`](https://github.com/JLRoper/agent-worktree-gui/commit/92cc05a1426d19c5a5ea7cc1652550eac76fe22c) · [compare v1.57.15...v1.57.17](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.15...v1.57.17)

### Fixed

- fix: the import repairs a live bundle it cannot read instead of refusing ([`92cc05a`](https://github.com/JLRoper/agent-worktree-gui/commit/92cc05a1426d19c5a5ea7cc1652550eac76fe22c))

## v1.57.15 — 2026-11-08 · 1 commit

[`dce7e96`](https://github.com/JLRoper/agent-worktree-gui/commit/dce7e96258cb7770b6307d74782ba93ec735dd4f) · [compare v1.57.14...v1.57.15](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.14...v1.57.15)

### Docs & tests

- docs: the pipeline window's stale bundle, and the one action that fixes it ([`dce7e96`](https://github.com/JLRoper/agent-worktree-gui/commit/dce7e96258cb7770b6307d74782ba93ec735dd4f))

## v1.57.14 — 2026-11-07 · 2 commits

[`33f1090`](https://github.com/JLRoper/agent-worktree-gui/commit/33f10901266fc7501af76a7e7e60fa561bff0770) · [compare v1.57.13...v1.57.14](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.13...v1.57.14)

### Fixed

- fix: replacing the scan pool retires it, and never signals a pid it does not own ([`94fce31`](https://github.com/JLRoper/agent-worktree-gui/commit/94fce316ad7441dddac4afa9c4f16178d626b4b3))

### Other

- chore: 1.57.14 — the version this landing carries ([`33f1090`](https://github.com/JLRoper/agent-worktree-gui/commit/33f10901266fc7501af76a7e7e60fa561bff0770))

## v1.57.13 — 2026-11-07 · 2 commits

[`7b8a4b6`](https://github.com/JLRoper/agent-worktree-gui/commit/7b8a4b625dbf972fb2f32561229123a9fa04c2c5) · [compare v1.57.12...v1.57.13](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.12...v1.57.13)

### Changed

- refactor: the queue cards move out of public/assistant.js into public/queue-cards.js ([`afc8910`](https://github.com/JLRoper/agent-worktree-gui/commit/afc89109a3e1c3428786400a673538cf4f9ad58c))

### Other

- chore: 1.57.13 - the version this landing carries ([`7b8a4b6`](https://github.com/JLRoper/agent-worktree-gui/commit/7b8a4b625dbf972fb2f32561229123a9fa04c2c5))

## v1.57.12 — 2026-11-07 · 3 commits

[`5bf2f3d`](https://github.com/JLRoper/agent-worktree-gui/commit/5bf2f3d18dad1fd978224669c504562dcf57bbd5) · [compare v1.57.11...v1.57.12](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.11...v1.57.12)

### Performance

- perf: a bounded test gate, a turn budget, and one gateway key ([`f89be5b`](https://github.com/JLRoper/agent-worktree-gui/commit/f89be5b5a8d07c6feae12b93f512a394e61ca3ad))

### Docs & tests

- docs: the step 8 report says which base its suite counts came from ([`1c60fbd`](https://github.com/JLRoper/agent-worktree-gui/commit/1c60fbdf2aa9dd69ec48c2728caa94e3204c9edd))

### Other

- chore: 1.57.12 — the version this landing carries ([`5bf2f3d`](https://github.com/JLRoper/agent-worktree-gui/commit/5bf2f3d18dad1fd978224669c504562dcf57bbd5))

## v1.57.11 — 2026-11-07 · 2 commits

[`70dc37a`](https://github.com/JLRoper/agent-worktree-gui/commit/70dc37a539802221c70257b6227f59f51e63a4ce) · [compare v1.57.10...v1.57.11](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.10...v1.57.11)

### Changed

- refactor: the assistant queue's route moves into routes/assistant-queue.js ([`7a33d01`](https://github.com/JLRoper/agent-worktree-gui/commit/7a33d013bdb17163e3a31cc6ad5ba360aa723c70))

### Other

- chore: 1.57.11 - the version this landing carries ([`70dc37a`](https://github.com/JLRoper/agent-worktree-gui/commit/70dc37a539802221c70257b6227f59f51e63a4ce))

## v1.57.10 — 2026-11-07 · 2 commits

[`91c1ae9`](https://github.com/JLRoper/agent-worktree-gui/commit/91c1ae9ce0a28dcde26a337c2f3e22a7ce6774c0) · [compare v1.57.9...v1.57.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.9...v1.57.10)

### Changed

- refactor: the turn's own face moves out of public/app.js into public/turns.js ([`88d9376`](https://github.com/JLRoper/agent-worktree-gui/commit/88d9376f623cb8f1aad8c0c03f2cc3e00e0967d6))

### Other

- chore: 1.57.10 - the version this landing carries ([`91c1ae9`](https://github.com/JLRoper/agent-worktree-gui/commit/91c1ae9ce0a28dcde26a337c2f3e22a7ce6774c0))

## v1.57.9 — 2026-11-07 · 2 commits

[`4a63afa`](https://github.com/JLRoper/agent-worktree-gui/commit/4a63afab00886ae6cf97549887f0cc004d232e75) · [compare v1.57.8...v1.57.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.8...v1.57.9)

### Changed

- refactor: the respond helpers move into lib/http/respond.js ([`660e3c9`](https://github.com/JLRoper/agent-worktree-gui/commit/660e3c980d4c751214f4fd70dc05a198ef13a742))

### Other

- chore: 1.57.9 — the version this landing carries ([`4a63afa`](https://github.com/JLRoper/agent-worktree-gui/commit/4a63afab00886ae6cf97549887f0cc004d232e75))

## v1.57.8 — 2026-11-07 · 3 commits

[`aaefdb1`](https://github.com/JLRoper/agent-worktree-gui/commit/aaefdb1464a4d983460d31a05e4b83e9cc217deb) · [compare v1.57.6...v1.57.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.6...v1.57.8)

### Changed

- refactor: the wake queue moves out of lib/assistant.js into lib/assistant/wakes.js ([`df45975`](https://github.com/JLRoper/agent-worktree-gui/commit/df459757d9327e6eb71c65f808938b6bf2bbd076))

### Docs & tests

- docs: render the changelog — 411 releases ([`3032b39`](https://github.com/JLRoper/agent-worktree-gui/commit/3032b398b594003bfdf4b9820644e7bc2b927f98))

### Other

- chore: 1.57.8 — the version this landing carries ([`aaefdb1`](https://github.com/JLRoper/agent-worktree-gui/commit/aaefdb1464a4d983460d31a05e4b83e9cc217deb))

## v1.57.6 — 2026-11-07 · 4 commits

[`b3996d5`](https://github.com/JLRoper/agent-worktree-gui/commit/b3996d577b273af88f05c80160c5fd37e3db6555) · [compare v1.57.5...v1.57.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.5...v1.57.6)

### Changed

- refactor: the deliverables list moves out of public/app.js into public/deliverables.js ([`8d1b354`](https://github.com/JLRoper/agent-worktree-gui/commit/8d1b3542ed833493e4be892c42fe34430f49ac4c))

### Docs & tests

- docs: render the changelog — 410 releases ([`526bee2`](https://github.com/JLRoper/agent-worktree-gui/commit/526bee2fd1fbc4ab145341102c720954a4622b41))
- docs: render the changelog — 410 releases ([`d64c213`](https://github.com/JLRoper/agent-worktree-gui/commit/d64c213f5e532ea84d70e2c73b651b1f1932da61))

### Other

- chore: 1.57.6 - the version this landing carries ([`b3996d5`](https://github.com/JLRoper/agent-worktree-gui/commit/b3996d577b273af88f05c80160c5fd37e3db6555))

## v1.57.5 — 2026-11-07 · 3 commits

[`72b31b7`](https://github.com/JLRoper/agent-worktree-gui/commit/72b31b7edaa9d1514263f0fe77b1f7656e35f74e) · [compare v1.57.4...v1.57.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.4...v1.57.5)

### Performance

- perf: the changelog render starts from the version the file carries ([`637069a`](https://github.com/JLRoper/agent-worktree-gui/commit/637069a3777d4b59dec80ad02f14e5d884a100a6))

### Docs & tests

- docs: render the changelog — 409 releases ([`df604b7`](https://github.com/JLRoper/agent-worktree-gui/commit/df604b7c02656192a3c3582e9242a1f13811298e))

### Other

- chore: 1.57.5 — the version this landing carries ([`72b31b7`](https://github.com/JLRoper/agent-worktree-gui/commit/72b31b7edaa9d1514263f0fe77b1f7656e35f74e))

## v1.57.4 — 2026-11-07 · 3 commits

[`cc18147`](https://github.com/JLRoper/agent-worktree-gui/commit/cc18147b754b0bdd73d1676db122a76d9836edc1) · [compare v1.57.3...v1.57.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.3...v1.57.4)

### Changed

- refactor: the chart's own code moves out of public/app.js into public/charts.js ([`638ec41`](https://github.com/JLRoper/agent-worktree-gui/commit/638ec41de38546b3779d6bb77c11d6ef75de4d88))

### Docs & tests

- docs: render the changelog - 407 releases ([`490c848`](https://github.com/JLRoper/agent-worktree-gui/commit/490c8481c4bae2e6484401ffb090da40474d8d5c))

### Other

- chore: 1.57.4 - the version this landing carries ([`cc18147`](https://github.com/JLRoper/agent-worktree-gui/commit/cc18147b754b0bdd73d1676db122a76d9836edc1))

## v1.57.3 — 2026-11-07 · 1 commit

[`2b10cec`](https://github.com/JLRoper/agent-worktree-gui/commit/2b10cece3d9919228701176b005a242058ee49c5) · [compare v1.57.2...v1.57.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.2...v1.57.3)

### Changed

- refactor: the standing rules move out of lib/assistant.js into lib/assistant/rules.js ([`2b10cec`](https://github.com/JLRoper/agent-worktree-gui/commit/2b10cece3d9919228701176b005a242058ee49c5))

## v1.57.2 — 2026-11-07 · 2 commits

[`8232ede`](https://github.com/JLRoper/agent-worktree-gui/commit/8232ede38bfcf5fb90d4ee17080436fa6f69126d) · [compare v1.57.1...v1.57.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.1...v1.57.2)

### Fixed

- fix: a route-less gate refuses to load, and a row with no PR settles on its verdict ([`ca6e027`](https://github.com/JLRoper/agent-worktree-gui/commit/ca6e027e87f855d311b3046cb46d8490500549ef))

### Other

- chore: 1.57.2 — the version this landing carries ([`8232ede`](https://github.com/JLRoper/agent-worktree-gui/commit/8232ede38bfcf5fb90d4ee17080436fa6f69126d))

## v1.57.1 — 2026-11-07 · 2 commits

[`b85e07c`](https://github.com/JLRoper/agent-worktree-gui/commit/b85e07c438ed18b68b335f51b3817ed259b36129) · [compare v1.57.0...v1.57.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.57.0...v1.57.1)

### Fixed

- fix: the version gate judges tags as origin publishes them, not as this clone holds them ([`d7ade92`](https://github.com/JLRoper/agent-worktree-gui/commit/d7ade9234631f27366b01cc66e8634c49f153465))

### Other

- chore: 1.57.1 — the version this landing carries ([`b85e07c`](https://github.com/JLRoper/agent-worktree-gui/commit/b85e07c438ed18b68b335f51b3817ed259b36129))

## v1.57.0 — 2026-11-07 · 3 commits

[`05d7300`](https://github.com/JLRoper/agent-worktree-gui/commit/05d7300d0e688a6bf489d045dae341ed92e0b2fb) · [compare v1.56.0...v1.57.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.56.0...v1.57.0)

### Added

- feat: the seven built-in ladders are PDL pipelines, and the ladder list ships empty ([`cdc0d00`](https://github.com/JLRoper/agent-worktree-gui/commit/cdc0d007821c174b81011729511b749de9643648))

### Docs & tests

- test: the suites follow the conversion — a fixture for the ladder shapes, and each route test writes its own catalogue ([`f0ae8fe`](https://github.com/JLRoper/agent-worktree-gui/commit/f0ae8fedafdcf3615a3b457a23af3a7b8dc57bbe))

### Other

- chore: 1.57.0 — the version this landing carries ([`05d7300`](https://github.com/JLRoper/agent-worktree-gui/commit/05d7300d0e688a6bf489d045dae341ed92e0b2fb))

## v1.56.0 — 2026-11-07 · 2 commits

[`7009eca`](https://github.com/JLRoper/agent-worktree-gui/commit/7009ecada0276df346392c6f8bc9e9ec9eb440df) · [compare v1.55.1...v1.56.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.55.1...v1.56.0)

### Added

- feat: a cut reuses the tree that already carries the task, and names new trees readably ([`f6f7ec4`](https://github.com/JLRoper/agent-worktree-gui/commit/f6f7ec417675b5bc1d40c0f0ddf32635141285ff))

### Other

- chore: 1.56.0 — the version this landing carries ([`7009eca`](https://github.com/JLRoper/agent-worktree-gui/commit/7009ecada0276df346392c6f8bc9e9ec9eb440df))

## v1.55.1 — 2026-11-07 · 1 commit

[`37b5339`](https://github.com/JLRoper/agent-worktree-gui/commit/37b5339d7461fc25f1fa28500b640a37d97754a8) · [compare v1.55.0...v1.55.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.55.0...v1.55.1)

### Changed

- refactor: the DOM helpers move out of public/app.js into public/dom.js ([`37b5339`](https://github.com/JLRoper/agent-worktree-gui/commit/37b5339d7461fc25f1fa28500b640a37d97754a8))

## v1.55.0 — 2026-11-07 · 1 commit

[`bb24c92`](https://github.com/JLRoper/agent-worktree-gui/commit/bb24c92d05ccc440c897c26862cea6ba7f9035d9) · [compare v1.54.4...v1.55.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.54.4...v1.55.0)

### Added

- feat: the Role tab previews any role's charter without changing a role ([`bb24c92`](https://github.com/JLRoper/agent-worktree-gui/commit/bb24c92d05ccc440c897c26862cea6ba7f9035d9))

## v1.54.4 — 2026-11-07 · 3 commits

[`1ca7a6b`](https://github.com/JLRoper/agent-worktree-gui/commit/1ca7a6b81f9bafcf0d7116742ae016f42f013dc7) · [compare v1.54.3...v1.54.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.54.3...v1.54.4)

### Fixed

- fix: the assistant float keeps its geometry across a resize drag ([`6d75159`](https://github.com/JLRoper/agent-worktree-gui/commit/6d75159d5c00bbde05ab52ec1ef1aa670233c1fe))

### Docs & tests

- docs: a gated PDL pipeline, walked on a copy of the state ([`35a9510`](https://github.com/JLRoper/agent-worktree-gui/commit/35a95102cf282e77b0b0bea5ca26e38a45a8c129))

### Other

- chore: 1.54.4 — the version this landing carries ([`1ca7a6b`](https://github.com/JLRoper/agent-worktree-gui/commit/1ca7a6b81f9bafcf0d7116742ae016f42f013dc7))

## v1.54.3 — 2026-11-07 · 2 commits

[`74a2047`](https://github.com/JLRoper/agent-worktree-gui/commit/74a20475c073251ed835c764e791bb096cdb09b3) · [compare v1.54.2...v1.54.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.54.2...v1.54.3)

### Fixed

- fix: the queue route writes the hold it is handed ([`5727244`](https://github.com/JLRoper/agent-worktree-gui/commit/57272442817c6ac99f2821d7c72d7d440d991a36))

### Other

- chore: 1.54.3 — the version this landing carries ([`74a2047`](https://github.com/JLRoper/agent-worktree-gui/commit/74a20475c073251ed835c764e791bb096cdb09b3))

## v1.54.2 — 2026-11-07 · 2 commits

[`e4e4be3`](https://github.com/JLRoper/agent-worktree-gui/commit/e4e4be31fb6f473a355b1e3dd14b6ac507c8b30a) · [compare v1.54.0...v1.54.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.54.0...v1.54.2)

### Performance

- perf: project meta is two spawns, and it runs in a pool worker ([`52a57de`](https://github.com/JLRoper/agent-worktree-gui/commit/52a57de7886d2135a75af2b5a22d2fdf7a9201b7))

### Other

- chore: 1.54.2 — the version this landing carries ([`e4e4be3`](https://github.com/JLRoper/agent-worktree-gui/commit/e4e4be31fb6f473a355b1e3dd14b6ac507c8b30a))

## v1.54.0 — 2026-11-07 · 4 commits

[`1388618`](https://github.com/JLRoper/agent-worktree-gui/commit/13886181073f5af4c8b6d735f431d40d041287fb) · [compare v1.53.6...v1.54.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.53.6...v1.54.0)

### Added

- feat: a queue row filed by another assistant says who filed it ([`a348a8a`](https://github.com/JLRoper/agent-worktree-gui/commit/a348a8abe4a1921ef8c4ee57185a72998722ab9c))

### Docs & tests

- docs: render the changelog — 21 releases ([`302846a`](https://github.com/JLRoper/agent-worktree-gui/commit/302846af8ae707ac48cb2fa82be929e670029960))
- test: pin the cross-assistant queue write and the 400 on a missing action ([`5d5332c`](https://github.com/JLRoper/agent-worktree-gui/commit/5d5332c7b80a80df0ad9ae450f88b15174b6e356))

### Other

- chore: 1.54.0 - the version this landing carries ([`1388618`](https://github.com/JLRoper/agent-worktree-gui/commit/13886181073f5af4c8b6d735f431d40d041287fb))

## v1.53.6 — 2026-11-07 · 2 commits

[`7ff0b7b`](https://github.com/JLRoper/agent-worktree-gui/commit/7ff0b7b6b2d761b982e6bf2c369be7328ab15e67) · [compare v1.53.5...v1.53.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.53.5...v1.53.6)

### Fixed

- fix: a carried QUEUE or MESSAGE line gets a key, and the row it files keeps it ([`0b08888`](https://github.com/JLRoper/agent-worktree-gui/commit/0b08888ccccf3a5d75ad41163be6abe2267be6c3))

### Other

- chore: 1.53.6 — the version this landing carries ([`7ff0b7b`](https://github.com/JLRoper/agent-worktree-gui/commit/7ff0b7b6b2d761b982e6bf2c369be7328ab15e67))

## v1.53.5 — 2026-11-07 · 3 commits

[`d74949a`](https://github.com/JLRoper/agent-worktree-gui/commit/d74949aa509b274c75175ef0759c1991ac84c824) · [compare v1.53.4...v1.53.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.53.4...v1.53.5)

### Docs & tests

- docs: render the changelog — 394 releases ([`4c8714a`](https://github.com/JLRoper/agent-worktree-gui/commit/4c8714a9ecca6e16d94e8d81750ee9b41cd10446))
- docs: render the changelog — 395 releases ([`c458e4a`](https://github.com/JLRoper/agent-worktree-gui/commit/c458e4a2e99fb296f81262ff9c0304af06d2c246))
- docs: the 279 unlanded lines are a post-merge tail main already carries ([`d74949a`](https://github.com/JLRoper/agent-worktree-gui/commit/d74949aa509b274c75175ef0759c1991ac84c824))

## v1.53.4 — 2026-11-07 · 4 commits

[`8d74c44`](https://github.com/JLRoper/agent-worktree-gui/commit/8d74c44b6edde5664302ba7bc86bdd0781dc8e47) · [compare v1.53.3...v1.53.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.53.3...v1.53.4)

### Added

- feat: a watchdog turn says so in a chip, not in its own prompt ([`11ee461`](https://github.com/JLRoper/agent-worktree-gui/commit/11ee46101ab29a4b43a31593bfbc6c34ae307ff0))

### Docs & tests

- test: pin the watchdog chip to originHtml's output ([`e0aaf5b`](https://github.com/JLRoper/agent-worktree-gui/commit/e0aaf5b7801047f625255e88ebb52f5440184837))
- docs: the watchdog chip on a real watchdog turn ([`69978a4`](https://github.com/JLRoper/agent-worktree-gui/commit/69978a4f58ed44963cdba2faf263d87b7e30e78e))

### Other

- chore: 1.53.4 — the version this landing carries ([`8d74c44`](https://github.com/JLRoper/agent-worktree-gui/commit/8d74c44b6edde5664302ba7bc86bdd0781dc8e47))

## v1.53.3 — 2026-11-07 · 2 commits

[`91752da`](https://github.com/JLRoper/agent-worktree-gui/commit/91752da4e75cbaada00cc1def62ea384f48dd6ad) · [compare v1.53.0...v1.53.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.53.0...v1.53.3)

### Fixed

- fix: the Role tab carries the charter text, and Settings is the one place a role changes ([`91752da`](https://github.com/JLRoper/agent-worktree-gui/commit/91752da4e75cbaada00cc1def62ea384f48dd6ad))

### Docs & tests

- docs: render the changelog — 393 releases ([`be7a149`](https://github.com/JLRoper/agent-worktree-gui/commit/be7a149b262b9d1cc5d50d0659ea252089493cef))

## v1.53.0 — 2026-11-07 · 1 commit

[`d5872be`](https://github.com/JLRoper/agent-worktree-gui/commit/d5872bed570e424e772ed292a70c843ecd338d84) · [compare v1.52.5...v1.53.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.5...v1.53.0)

### Added

- feat: the four PDL pipelines in the Settings dropdown, drawn by the map ([`d5872be`](https://github.com/JLRoper/agent-worktree-gui/commit/d5872bed570e424e772ed292a70c843ecd338d84))

## v1.52.5 — 2026-11-07 · 2 commits

[`c0e9401`](https://github.com/JLRoper/agent-worktree-gui/commit/c0e94017e67d96fd80e92832799306d3b6644199) · [compare v1.52.4...v1.52.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.4...v1.52.5)

### Fixed

- fix: bound the tab's console buffers - what the server lists, a ceiling, no second copy ([`d8c45cb`](https://github.com/JLRoper/agent-worktree-gui/commit/d8c45cbf99a1799b51b7f17c36ac4713c8f319f4))

### Other

- chore: 1.52.5 — the version this landing carries ([`c0e9401`](https://github.com/JLRoper/agent-worktree-gui/commit/c0e94017e67d96fd80e92832799306d3b6644199))

## v1.52.4 — 2026-11-07 · 2 commits

[`28c0b47`](https://github.com/JLRoper/agent-worktree-gui/commit/28c0b47fb2009d93a0702822aac2b50ff98c5622) · [compare v1.52.3...v1.52.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.3...v1.52.4)

### Fixed

- fix(assistant): the system block is one constant string, so a provider can cache it ([`6ddce9f`](https://github.com/JLRoper/agent-worktree-gui/commit/6ddce9f159e403766e748780a2cc2e569cb4f62c))

### Other

- chore: 1.52.4 — the version this landing carries ([`28c0b47`](https://github.com/JLRoper/agent-worktree-gui/commit/28c0b47fb2009d93a0702822aac2b50ff98c5622))

## v1.52.3 — 2026-11-07 · 2 commits

[`db5307a`](https://github.com/JLRoper/agent-worktree-gui/commit/db5307a2a9a5610927b95c07fb4c2e5077087653) · [compare v1.52.2...v1.52.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.2...v1.52.3)

### Docs & tests

- docs: render the changelog — 389 releases ([`24296ef`](https://github.com/JLRoper/agent-worktree-gui/commit/24296ef86dbe0cba1ae53ec7ecdd3cf361f2aafa))
- docs: triage every worktree - 77 released, 7 kept, two features landed ([`db5307a`](https://github.com/JLRoper/agent-worktree-gui/commit/db5307a2a9a5610927b95c07fb4c2e5077087653))

## v1.52.2 — 2026-11-07 · 3 commits

[`098b5f9`](https://github.com/JLRoper/agent-worktree-gui/commit/098b5f906d1a8238b24bc3fec70acf31477568e7) · [compare v1.52.1...v1.52.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.1...v1.52.2)

### Fixed

- fix: the notes tab - one name for the pad, and one rules list ([`a21281b`](https://github.com/JLRoper/agent-worktree-gui/commit/a21281b896c1d17cf4b9366517034f3851f457a7))

### Docs & tests

- docs: render the changelog — 388 releases ([`67a8ab6`](https://github.com/JLRoper/agent-worktree-gui/commit/67a8ab6d7941526f87d25624cc45122282251a90))

### Other

- chore: 1.52.2 — the version this landing carries ([`098b5f9`](https://github.com/JLRoper/agent-worktree-gui/commit/098b5f906d1a8238b24bc3fec70acf31477568e7))

## v1.52.1 — 2026-11-07 · 1 commit

[`aa620ff`](https://github.com/JLRoper/agent-worktree-gui/commit/aa620ff532ba93f5b1cbd78e13d04f0c8b1161fe) · [compare v1.52.0...v1.52.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.52.0...v1.52.1)

### Docs & tests

- docs: trace the Director QUEUE re-carry to its missing key ([`aa620ff`](https://github.com/JLRoper/agent-worktree-gui/commit/aa620ff532ba93f5b1cbd78e13d04f0c8b1161fe))

## v1.52.0 — 2026-11-07 · 3 commits

[`82794b0`](https://github.com/JLRoper/agent-worktree-gui/commit/82794b03df04ced4ba9137e28363ed838659ea8e) · [compare v1.51.1...v1.52.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.51.1...v1.52.0)

### Added

- feat(assistant): a hard restart moves one assistant to a fresh thread ([`4eede34`](https://github.com/JLRoper/agent-worktree-gui/commit/4eede34d93d122b3057d0e5d5ced174e99fa0213))

### Docs & tests

- test(assistant): the charter rides the system half, not the turn preamble ([`b48612e`](https://github.com/JLRoper/agent-worktree-gui/commit/b48612ef3c70c62c7d2aa9be78df64da6628dd19))

### Other

- chore: 1.52.0 — the version this landing carries ([`82794b0`](https://github.com/JLRoper/agent-worktree-gui/commit/82794b03df04ced4ba9137e28363ed838659ea8e))

## v1.51.1 — 2026-11-07 · 4 commits

[`44a39eb`](https://github.com/JLRoper/agent-worktree-gui/commit/44a39ebb49cc109d9ba4ea268eabcfe6cad7c633) · [compare v1.51.0...v1.51.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.51.0...v1.51.1)

### Docs & tests

- docs: render the changelog — 385 releases ([`f485824`](https://github.com/JLRoper/agent-worktree-gui/commit/f4858241e41c914b1d95c54c08c2120f0f41fb6e))
- docs: correct the console memory note against the code ([`8531de7`](https://github.com/JLRoper/agent-worktree-gui/commit/8531de7b44c7cb9d3436d3c9f279a93602ef6492))
- docs: review the console memory note against the code and the raw run ([`f0c81bf`](https://github.com/JLRoper/agent-worktree-gui/commit/f0c81bf06126ebf9b3bf51028a4f3507fa141f65))

### Other

- chore: 1.51.1 - the version this landing carries ([`44a39eb`](https://github.com/JLRoper/agent-worktree-gui/commit/44a39ebb49cc109d9ba4ea268eabcfe6cad7c633))

## v1.51.0 — 2026-11-07 · 3 commits

[`cef36be`](https://github.com/JLRoper/agent-worktree-gui/commit/cef36be54083897c00b2643d2a343d86dbe221ea) · [compare v1.50.9...v1.51.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.9...v1.51.0)

### Added

- feat(version): a lane claims its number by pushing its tag ([`de36fc1`](https://github.com/JLRoper/agent-worktree-gui/commit/de36fc15a923d90bccbbfaa0baa6551d5220a61d))

### Docs & tests

- test(version): anchor the fixture's own number, and count the claims the gate sees ([`a17efdc`](https://github.com/JLRoper/agent-worktree-gui/commit/a17efdc5e66cbb23c623746b43f67d8752ba69a9))

### Other

- chore: 1.51.0 — the version this landing carries ([`cef36be`](https://github.com/JLRoper/agent-worktree-gui/commit/cef36be54083897c00b2643d2a343d86dbe221ea))

## v1.50.9 — 2026-11-07 · 2 commits

[`8566b66`](https://github.com/JLRoper/agent-worktree-gui/commit/8566b66aade07ad140c274c9d105c5ac4aea941f) · [compare v1.50.8...v1.50.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.8...v1.50.9)

### Fixed

- fix: wire the queue-line-dim gate into the scripts it declares ([`8566b66`](https://github.com/JLRoper/agent-worktree-gui/commit/8566b66aade07ad140c274c9d105c5ac4aea941f))

### Docs & tests

- docs: render the changelog — 383 releases ([`bb7b4df`](https://github.com/JLRoper/agent-worktree-gui/commit/bb7b4df55c680db8cff9790d309596315dd44094))

## v1.50.8 — 2026-11-07 · 1 commit

[`2035cc3`](https://github.com/JLRoper/agent-worktree-gui/commit/2035cc377ae6aafb45ac3cda0b50e5777e94d9f0) · [compare v1.50.7...v1.50.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.7...v1.50.8)

### Added

- feat: a landed QUEUE row and the Director's outbound lines are dim thread lines ([`2035cc3`](https://github.com/JLRoper/agent-worktree-gui/commit/2035cc377ae6aafb45ac3cda0b50e5777e94d9f0))

## v1.50.7 — 2026-11-07 · 2 commits

[`5ad18dc`](https://github.com/JLRoper/agent-worktree-gui/commit/5ad18dc287f54633e606db248ef680f6cc446aa1) · [compare v1.50.6...v1.50.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.6...v1.50.7)

### Docs & tests

- docs: render the changelog - 381 releases ([`b699291`](https://github.com/JLRoper/agent-worktree-gui/commit/b699291f6ca54092b7713000ae8c4bc530f514dd))
- docs: measure what a long-lived tab retains per turn ([`5ad18dc`](https://github.com/JLRoper/agent-worktree-gui/commit/5ad18dc287f54633e606db248ef680f6cc446aa1))

## v1.50.6 — 2026-11-07 · 5 commits

[`11b7d61`](https://github.com/JLRoper/agent-worktree-gui/commit/11b7d618e4b127e7b7a7876186e6e10a1d658860) · [compare v1.50.5...v1.50.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.5...v1.50.6)

### Added

- feat: one PDL reading, so the queue picker and Settings list the same pipelines ([`cc3dbf5`](https://github.com/JLRoper/agent-worktree-gui/commit/cc3dbf5906a1922bccde99d9f4b6cd341423fce2))

### Docs & tests

- docs: render the changelog — 380 releases ([`c665d7c`](https://github.com/JLRoper/agent-worktree-gui/commit/c665d7c72924003dd276199feadd93f44496803e))
- docs: the two pipeline definitions and the one PDL source ([`2098d43`](https://github.com/JLRoper/agent-worktree-gui/commit/2098d4380e226f59653ca4ed394e53e606ed3dd5))

### Other

- chore: record the base's own root-scan fixture so a push from it is not refused ([`29d9bea`](https://github.com/JLRoper/agent-worktree-gui/commit/29d9bea5101fc5ee70c4d2d23507c70cc54f5621))
- chore: 1.50.6 — the version this landing carries ([`11b7d61`](https://github.com/JLRoper/agent-worktree-gui/commit/11b7d618e4b127e7b7a7876186e6e10a1d658860))

## v1.50.5 — 2026-11-07 · 3 commits

[`461acb4`](https://github.com/JLRoper/agent-worktree-gui/commit/461acb4b63b7ee715cd1f1d0ff7aed503561ea13) · [compare v1.50.4...v1.50.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.4...v1.50.5)

### Fixed

- fix: the tier counters are the fleet's split, not the visible slice ([`b8e9888`](https://github.com/JLRoper/agent-worktree-gui/commit/b8e98885937127cafcc4009ea683faa4dec19ee2))

### Docs & tests

- docs: render the changelog — 379 releases ([`2b11be8`](https://github.com/JLRoper/agent-worktree-gui/commit/2b11be811006a45b8b78761195051aca1dcda77a))

### Other

- chore: 1.50.5 — the version this landing carries ([`461acb4`](https://github.com/JLRoper/agent-worktree-gui/commit/461acb4b63b7ee715cd1f1d0ff7aed503561ea13))

## v1.50.4 — 2026-11-07 · 3 commits

[`c42c5cb`](https://github.com/JLRoper/agent-worktree-gui/commit/c42c5cbfa03e6729f5a2f5e4cbc8be9534c23f7d) · [compare v1.50.3...v1.50.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.3...v1.50.4)

### Added

- feat: a folder header says how many of its projects are on the frequent scan ([`41eb51d`](https://github.com/JLRoper/agent-worktree-gui/commit/41eb51d43a57e5c4ac2653c8e110f35e90fe9639))

### Docs & tests

- docs: render the changelog — 378 releases ([`d22a680`](https://github.com/JLRoper/agent-worktree-gui/commit/d22a680b8abe6a9f64d7a513d93fe5941897d0be))

### Other

- chore: 1.50.4 — the version this landing carries ([`c42c5cb`](https://github.com/JLRoper/agent-worktree-gui/commit/c42c5cbfa03e6729f5a2f5e4cbc8be9534c23f7d))

## v1.50.3 — 2026-11-07 · 4 commits

[`eedf510`](https://github.com/JLRoper/agent-worktree-gui/commit/eedf510a006c3ac732b94c9dff385e56f2c43779) · [compare v1.50.2...v1.50.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.2...v1.50.3)

### Fixed

- fix: the host bar's four controls wrap as one group ([`988b773`](https://github.com/JLRoper/agent-worktree-gui/commit/988b7737ac86b9b7377a82e6c3af3dc86693fe35))
- fix: a page load promotes nothing, and promotions run one at a time ([`f92781c`](https://github.com/JLRoper/agent-worktree-gui/commit/f92781c1b5260d9ef004e9224ecfdf7e4c977b15))

### Docs & tests

- docs: render the changelog — 377 releases ([`5ce9d38`](https://github.com/JLRoper/agent-worktree-gui/commit/5ce9d38f27122a27875ea632b8a92ae9e16349e4))

### Other

- chore: 1.50.3 — the version this landing carries ([`eedf510`](https://github.com/JLRoper/agent-worktree-gui/commit/eedf510a006c3ac732b94c9dff385e56f2c43779))

## v1.50.2 — 2026-11-07 · 3 commits

[`134dd38`](https://github.com/JLRoper/agent-worktree-gui/commit/134dd384304dd8100bfaf221275b514c8fc89f87) · [compare v1.50.1...v1.50.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.1...v1.50.2)

### Fixed

- fix: a static request is served the bundle the watcher proved, never a check ([`de75803`](https://github.com/JLRoper/agent-worktree-gui/commit/de7580341ab0d60c7023c48dc47c0ae133d477b2))

### Docs & tests

- docs: render the changelog — 376 releases ([`b9fdc7a`](https://github.com/JLRoper/agent-worktree-gui/commit/b9fdc7ad6b42d3d34f4fe7d2a93dac1c73cef2cc))

### Other

- chore: 1.50.2 — the version this landing carries ([`134dd38`](https://github.com/JLRoper/agent-worktree-gui/commit/134dd384304dd8100bfaf221275b514c8fc89f87))

## v1.50.1 — 2026-11-07 · 2 commits

[`e79b3aa`](https://github.com/JLRoper/agent-worktree-gui/commit/e79b3aa2aa4103c408ab0dfa870d7ece298f2a7a) · [compare v1.50.0...v1.50.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.50.0...v1.50.1)

### Fixed

- fix: release notes keep the list when a refresh fails ([`40415f5`](https://github.com/JLRoper/agent-worktree-gui/commit/40415f5c895123fae343290cc1b45688c14f8caf))

### Other

- chore: 1.50.1 — the version this landing carries ([`e79b3aa`](https://github.com/JLRoper/agent-worktree-gui/commit/e79b3aa2aa4103c408ab0dfa870d7ece298f2a7a))

## v1.50.0 — 2026-11-07 · 2 commits

[`cc1607f`](https://github.com/JLRoper/agent-worktree-gui/commit/cc1607f33e11367c4eff0f680765a1a2617c7d32) · [compare v1.49.3...v1.50.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.49.3...v1.50.0)

### Other

- Draw a worktree cut from another under its parent row, foldable ([`7aed877`](https://github.com/JLRoper/agent-worktree-gui/commit/7aed877194c850da446df6d797305b14f496977d))
- chore: 1.50.0 — the version this landing carries ([`cc1607f`](https://github.com/JLRoper/agent-worktree-gui/commit/cc1607f33e11367c4eff0f680765a1a2617c7d32))

## v1.49.3 — 2026-11-07 · 3 commits

[`38276af`](https://github.com/JLRoper/agent-worktree-gui/commit/38276af4ed40135c6181e0d2f5640786fc2a2345) · [compare v1.49.2...v1.49.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.49.2...v1.49.3)

### Fixed

- fix: a dead run is reported once, not on every watchdog pass ([`1e607bf`](https://github.com/JLRoper/agent-worktree-gui/commit/1e607bff9aa4588fcf6c732fef36722dde10093e))

### Docs & tests

- docs: render the changelog — 373 releases ([`b9ba22d`](https://github.com/JLRoper/agent-worktree-gui/commit/b9ba22d5513d718def3045f4b0d1cb01e92382e0))

### Other

- chore: 1.49.3 - the version this landing carries ([`38276af`](https://github.com/JLRoper/agent-worktree-gui/commit/38276af4ed40135c6181e0d2f5640786fc2a2345))

## v1.49.2 — 2026-11-07 · 3 commits

[`bacd972`](https://github.com/JLRoper/agent-worktree-gui/commit/bacd972b44393c840273fde1f892316c9b6a59a8) · [compare v1.49.1...v1.49.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.49.1...v1.49.2)

### Fixed

- fix: the thinking toggle writes only the newest thought, never history ([`17f1d9f`](https://github.com/JLRoper/agent-worktree-gui/commit/17f1d9f6d2acd1c69d1b2c18e312b3273d7cf060))

### Docs & tests

- docs: render the changelog — 372 releases ([`729062d`](https://github.com/JLRoper/agent-worktree-gui/commit/729062d9dafb6afcbcf5e7aa57ed8b8d2af7c414))

### Other

- chore: 1.49.2 - the version this landing carries (1.49.1 is claimed by wtgui/round-5-s-draft-worker-f) ([`bacd972`](https://github.com/JLRoper/agent-worktree-gui/commit/bacd972b44393c840273fde1f892316c9b6a59a8))

## v1.49.1 — 2026-11-07 · 2 commits

[`477ffb2`](https://github.com/JLRoper/agent-worktree-gui/commit/477ffb27886bee4616327e20c3d91516d669f697) · [compare v1.49.0...v1.49.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.49.0...v1.49.1)

### Fixed

- fix: every done-run park settles the status, thread and job it parked on ([`1f51386`](https://github.com/JLRoper/agent-worktree-gui/commit/1f513864ef1625b7b78b97393872d97c98d9b7fc))

### Other

- chore: 1.49.1 — the version this landing carries ([`477ffb2`](https://github.com/JLRoper/agent-worktree-gui/commit/477ffb27886bee4616327e20c3d91516d669f697))

## v1.49.0 — 2026-11-07 · 3 commits

[`db73d1d`](https://github.com/JLRoper/agent-worktree-gui/commit/db73d1d20e2dad53a4616a52abc5ebbfe2d9b582) · [compare v1.48.4...v1.49.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.48.4...v1.49.0)

### Performance

- perf: a turn appends its queue digest, not the standing briefing ([`db73d1d`](https://github.com/JLRoper/agent-worktree-gui/commit/db73d1d20e2dad53a4616a52abc5ebbfe2d9b582))

### Docs & tests

- test: the spawn harness takes its roots from the caller, not a drive letter ([`60472e9`](https://github.com/JLRoper/agent-worktree-gui/commit/60472e970002880e301987457b064ea293b79c6a))
- docs: render the changelog — 370 releases ([`f94ae60`](https://github.com/JLRoper/agent-worktree-gui/commit/f94ae60f34898d1246812b6ad025fb0a4827a731))

## v1.48.4 — 2026-11-07 · 4 commits

[`bf3b391`](https://github.com/JLRoper/agent-worktree-gui/commit/bf3b3912f0d3f5e5bc430fd535efab12ce1e33b5) · [compare v1.48.2...v1.48.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.48.2...v1.48.4)

### Fixed

- fix: an old-tier project runs no git outside the hourly stat check ([`85fd97a`](https://github.com/JLRoper/agent-worktree-gui/commit/85fd97a56ed01fe9daa603943d0aeba68b3e38f0))

### Docs & tests

- docs: render the changelog — 369 releases ([`9bbb847`](https://github.com/JLRoper/agent-worktree-gui/commit/9bbb847eb408738e494ed99bd7266132c80e0645))
- test: the git-spawn harness hands the registry the record it seeded ([`219f3dc`](https://github.com/JLRoper/agent-worktree-gui/commit/219f3dcbf3f95a27aff7a7d67a05940f0519a7dd))

### Other

- chore: 1.48.4 — the version this landing carries ([`bf3b391`](https://github.com/JLRoper/agent-worktree-gui/commit/bf3b3912f0d3f5e5bc430fd535efab12ce1e33b5))

## v1.48.2 — 2026-11-07 · 3 commits

[`cb3c9b3`](https://github.com/JLRoper/agent-worktree-gui/commit/cb3c9b306d8ed4246f118ffb9d8201956260414c) · [compare v1.48.1...v1.48.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.48.1...v1.48.2)

### Fixed

- fix: recency is the last commit, and an unknown date is gated ([`c85e7b2`](https://github.com/JLRoper/agent-worktree-gui/commit/c85e7b2f6b0c3bf64340029ff0e76a36dfc26daa))

### Docs & tests

- docs: render the changelog — 368 releases ([`6f50025`](https://github.com/JLRoper/agent-worktree-gui/commit/6f500259ec7b51f5fc4f53c77af5a02a500e0ee4))

### Other

- chore: 1.48.2 — the version this landing carries ([`cb3c9b3`](https://github.com/JLRoper/agent-worktree-gui/commit/cb3c9b306d8ed4246f118ffb9d8201956260414c))

## v1.48.1 — 2026-11-07 · 3 commits

[`2437969`](https://github.com/JLRoper/agent-worktree-gui/commit/243796945ef45b40e4674741d55e934d3d0df098) · [compare v1.48.0...v1.48.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.48.0...v1.48.1)

### Performance

- perf: the old tier's gate reads the worktree, not four .git stats ([`5b68ead`](https://github.com/JLRoper/agent-worktree-gui/commit/5b68ead1c37ef6ee82a5d9ec0e1c6ff11cae80a5))

### Docs & tests

- docs: render the changelog — 367 releases ([`c055207`](https://github.com/JLRoper/agent-worktree-gui/commit/c0552079661cdb5e71a4aad69018c66d3d6fcfe3))

### Other

- chore: 1.48.1 — the version this landing carries ([`2437969`](https://github.com/JLRoper/agent-worktree-gui/commit/243796945ef45b40e4674741d55e934d3d0df098))

## v1.48.0 — 2026-11-07 · 2 commits

[`f4fa724`](https://github.com/JLRoper/agent-worktree-gui/commit/f4fa7248aeed762b77b10f2f9f38b78c65af395f) · [compare v1.47.0...v1.48.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.47.0...v1.48.0)

### Added

- feat: a MESSAGE line carries the sender turn's attachments ([`27b159e`](https://github.com/JLRoper/agent-worktree-gui/commit/27b159eaedf184aa81f9c5036075eccd50f3ce4e))

### Other

- chore: 1.48.0 — the version this landing carries ([`f4fa724`](https://github.com/JLRoper/agent-worktree-gui/commit/f4fa7248aeed762b77b10f2f9f38b78c65af395f))

## v1.47.0 — 2026-11-07 · 3 commits

[`057cddf`](https://github.com/JLRoper/agent-worktree-gui/commit/057cddf39e5c6812d9c2598aa145206db9d0f8b5) · [compare v1.45.4...v1.47.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.45.4...v1.47.0)

### Docs & tests

- docs: render the changelog — 365 releases ([`549187e`](https://github.com/JLRoper/agent-worktree-gui/commit/549187e31639546f91cdd642936acc854da85aa1))

### Other

- Fold every turn on the page the pager just left ([`ff8cd8e`](https://github.com/JLRoper/agent-worktree-gui/commit/ff8cd8e64915bdabdae75d2ff3e80feb7473cc4f))
- chore: 1.47.0 — the version this landing carries ([`057cddf`](https://github.com/JLRoper/agent-worktree-gui/commit/057cddf39e5c6812d9c2598aa145206db9d0f8b5))

## v1.45.4 — 2026-11-07 · 2 commits

[`6ddae59`](https://github.com/JLRoper/agent-worktree-gui/commit/6ddae599934b18dc265047c528e6779af9b374e6) · [compare v1.45.3...v1.45.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.45.3...v1.45.4)

### Docs & tests

- docs: render the changelog — 364 releases ([`f7ac9fb`](https://github.com/JLRoper/agent-worktree-gui/commit/f7ac9fb3e09a4264f58ad4b3a226942d1b3a79cb))
- docs: the round-5 record reads the drive's own hand-off ([`6ddae59`](https://github.com/JLRoper/agent-worktree-gui/commit/6ddae599934b18dc265047c528e6779af9b374e6))

## v1.45.3 — 2026-11-07 · 2 commits

[`9c90790`](https://github.com/JLRoper/agent-worktree-gui/commit/9c90790884597a3a86cc4d232615cf0177f311e2) · [compare v1.45.2...v1.45.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.45.2...v1.45.3)

### Fixed

- fix: a panel restart frees the port before it starts the replacement ([`5cfa4d7`](https://github.com/JLRoper/agent-worktree-gui/commit/5cfa4d7a407618a94a9f0c5cc9b56413280a2c43))

### Other

- chore: 1.45.3 — the version this landing carries ([`9c90790`](https://github.com/JLRoper/agent-worktree-gui/commit/9c90790884597a3a86cc4d232615cf0177f311e2))

## v1.45.2 — 2026-11-07 · 6 commits

[`7a1547f`](https://github.com/JLRoper/agent-worktree-gui/commit/7a1547f0d7666b30c9bfe4b9f1da67444931b218) · [compare v1.45.0...v1.45.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.45.0...v1.45.2)

### Fixed

- fix: a probe timeout is not the gateway being unusable ([`7a1547f`](https://github.com/JLRoper/agent-worktree-gui/commit/7a1547f0d7666b30c9bfe4b9f1da67444931b218))

### Docs & tests

- docs: render the changelog — 362 releases ([`a039c1f`](https://github.com/JLRoper/agent-worktree-gui/commit/a039c1f9aefdb34859647a1bd719694d61946f8a))
- docs: the panel's seconds are its own child processes ([`0fe56c1`](https://github.com/JLRoper/agent-worktree-gui/commit/0fe56c1b9f9f7169cdbdb0d2ef87e6ef6d956196))
- docs: name the checkout and the scratch relatively ([`504a842`](https://github.com/JLRoper/agent-worktree-gui/commit/504a842b6db7d903bef1d2c58d1f8599349dff8c))
- docs: a parked stage run still names the run it parked on ([`67fd3fc`](https://github.com/JLRoper/agent-worktree-gui/commit/67fd3fc140ec10311614881c917cc9bb7fe18a9e))
- docs: the critique names nine faults in the parked-run note ([`b0a382f`](https://github.com/JLRoper/agent-worktree-gui/commit/b0a382fbdaf6125f0a051da8ed926e64dff0db89))

## v1.45.0 — 2026-11-06 · 2 commits

[`8c81166`](https://github.com/JLRoper/agent-worktree-gui/commit/8c8116642a99c7a8db8aca85104da9046b5aeff7) · [compare v1.44.3...v1.45.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.44.3...v1.45.0)

### Added

- feat: three header labels in one shape, and Pause moves into Settings ([`8c81166`](https://github.com/JLRoper/agent-worktree-gui/commit/8c8116642a99c7a8db8aca85104da9046b5aeff7))

### Docs & tests

- docs: render the changelog — 361 releases ([`0e7ad3e`](https://github.com/JLRoper/agent-worktree-gui/commit/0e7ad3e02de87fe27eca44bc465ea5ddfbad1c7e))

## v1.44.3 — 2026-11-06 · 4 commits

[`3a69c39`](https://github.com/JLRoper/agent-worktree-gui/commit/3a69c39efad04b2cd2922b824ae270ee6f9239d3) · [compare v1.44.2...v1.44.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.44.2...v1.44.3)

### Fixed

- fix: the rule cap trims the oldest assistant rule, never the reader's ([`5f50df1`](https://github.com/JLRoper/agent-worktree-gui/commit/5f50df1611caf3562508bacf997a84a607eb916b))

### Docs & tests

- docs: render the changelog — 360 releases ([`1fb9eb7`](https://github.com/JLRoper/agent-worktree-gui/commit/1fb9eb70d242d6e5dbdd764d8b3445f7595820a5))
- docs: correct the prior-audit comparison in the token-spend report ([`9f94a11`](https://github.com/JLRoper/agent-worktree-gui/commit/9f94a116a47296196d50656a6053fa73ac5e0e8c))

### Other

- chore: 1.44.3 — the version this landing carries ([`3a69c39`](https://github.com/JLRoper/agent-worktree-gui/commit/3a69c39efad04b2cd2922b824ae270ee6f9239d3))

## v1.44.2 — 2026-11-06 · 4 commits

[`17184c6`](https://github.com/JLRoper/agent-worktree-gui/commit/17184c620678824a4f3d83deca5db968cc280000) · [compare v1.44.1...v1.44.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.44.1...v1.44.2)

### Added

- feat: the flow dialog opens on the map page's chart, read-only, by default ([`49c2998`](https://github.com/JLRoper/agent-worktree-gui/commit/49c299853efa832a870e5f87c91ef6b62561c89a))

### Docs & tests

- test: prove the dialog's preview against the page it copies ([`6040979`](https://github.com/JLRoper/agent-worktree-gui/commit/60409793cd1e5b7148c3cd8b5a7b4076e47ca6f3))
- docs: render the changelog — 359 releases ([`daa0012`](https://github.com/JLRoper/agent-worktree-gui/commit/daa00125df6e85d0911ee08c2c3c01064db2bad9))
- docs: what a panel turn sends, and what its two counters count ([`17184c6`](https://github.com/JLRoper/agent-worktree-gui/commit/17184c620678824a4f3d83deca5db968cc280000))

## v1.44.1 — 2026-11-06 · 2 commits

[`d9c3788`](https://github.com/JLRoper/agent-worktree-gui/commit/d9c37885990c73d806cd63db6cb8d9fcfc6349ae) · [compare v1.44.0...v1.44.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.44.0...v1.44.1)

### Added

- feat: the map page's mermaid card is one shared renderer ([`d9c3788`](https://github.com/JLRoper/agent-worktree-gui/commit/d9c37885990c73d806cd63db6cb8d9fcfc6349ae))

### Docs & tests

- docs: render the changelog — 358 releases ([`9e573a0`](https://github.com/JLRoper/agent-worktree-gui/commit/9e573a082e7a0f46cd4c8a54292594a2d8c890d4))

## v1.44.0 — 2026-11-06 · 4 commits

[`82de359`](https://github.com/JLRoper/agent-worktree-gui/commit/82de3593aa035f9e3f807b5108d34615a6578d87) · [compare v1.43.8...v1.44.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.8...v1.44.0)

### Added

- feat: two tiers for discovery and the scan, with an hourly stat gate on old repos ([`82de359`](https://github.com/JLRoper/agent-worktree-gui/commit/82de3593aa035f9e3f807b5108d34615a6578d87))

### Docs & tests

- docs: the tier split's promotion signal, measured ([`af6bd5c`](https://github.com/JLRoper/agent-worktree-gui/commit/af6bd5cc31c2b856c4fc7cc8895cf6b8e262fc2a))
- docs: render the changelog — 357 releases ([`fc8e6d0`](https://github.com/JLRoper/agent-worktree-gui/commit/fc8e6d007514ac923481128e55d01c390663cadd))
- docs: correct the gate's per-tier totals to the measured values ([`73def4f`](https://github.com/JLRoper/agent-worktree-gui/commit/73def4fd10204551c4c8302b17bf2b36eea011da))

## v1.43.8 — 2026-11-06 · 4 commits

[`60e823e`](https://github.com/JLRoper/agent-worktree-gui/commit/60e823e14ff184645d4b35ceec3e70c5a9369329) · [compare v1.43.7...v1.43.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.7...v1.43.8)

### Fixed

- fix: a stamp's fraction is any length, and the refusal names the fault ([`0544965`](https://github.com/JLRoper/agent-worktree-gui/commit/05449652c2e740a2598b633edfaa790e573b349b))
- fix: a failed run's park settles the run it parked on, not only the decision ([`70819f6`](https://github.com/JLRoper/agent-worktree-gui/commit/70819f6170482012c78008a33cbdf40dd8c1a85a))

### Docs & tests

- docs: render the changelog — 356 releases ([`05ddada`](https://github.com/JLRoper/agent-worktree-gui/commit/05ddada6cb4ac3b4c3cffafd4b621657a3f5325e))

### Other

- chore: 1.43.8 — the version this landing carries ([`60e823e`](https://github.com/JLRoper/agent-worktree-gui/commit/60e823e14ff184645d4b35ceec3e70c5a9369329))

## v1.43.7 — 2026-11-06 · 3 commits

[`0897fa7`](https://github.com/JLRoper/agent-worktree-gui/commit/0897fa766fe956e4cc816b088033e2abad95175e) · [compare v1.43.6...v1.43.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.6...v1.43.7)

### Docs & tests

- docs: render the changelog — 355 releases ([`1b03f0a`](https://github.com/JLRoper/agent-worktree-gui/commit/1b03f0a3818cabc9593061e147208fc39620bb3a))
- docs: the nine next steps, each verdict read from the tree that carries it ([`237d72e`](https://github.com/JLRoper/agent-worktree-gui/commit/237d72e2961d3e0f4f0ac7188cfaaa8a3974f273))

### Other

- chore: 1.43.7 — the version this landing carries ([`0897fa7`](https://github.com/JLRoper/agent-worktree-gui/commit/0897fa766fe956e4cc816b088033e2abad95175e))

## v1.43.6 — 2026-11-06 · 2 commits

[`0e387c0`](https://github.com/JLRoper/agent-worktree-gui/commit/0e387c0d1e333f8f01dba6c275ed9feac276a3fc) · [compare v1.43.5...v1.43.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.5...v1.43.6)

### Fixed

- fix: every helper the panel starts is tracked and killed with its tree ([`0e387c0`](https://github.com/JLRoper/agent-worktree-gui/commit/0e387c0d1e333f8f01dba6c275ed9feac276a3fc))

### Docs & tests

- docs: render the changelog — 354 releases ([`bfbfd05`](https://github.com/JLRoper/agent-worktree-gui/commit/bfbfd05f5d677f8b06da77d7c83466abd250ff2b))

## v1.43.5 — 2026-11-06 · 4 commits

[`cf6b52e`](https://github.com/JLRoper/agent-worktree-gui/commit/cf6b52e68d45b31b99ee9f51f8352fd291978b96) · [compare v1.43.4...v1.43.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.4...v1.43.5)

### Fixed

- fix: watch the bundle for edits instead of statting it on every request (#491) ([`468cf19`](https://github.com/JLRoper/agent-worktree-gui/commit/468cf19f4b928e0d13a57efec98e2190894bb257))
- fix: the assistant's title row owns its own box, so the float's header is never clipped ([`b95f569`](https://github.com/JLRoper/agent-worktree-gui/commit/b95f56903f642927a234fba180db22027c3634ce))

### Docs & tests

- docs: render the changelog — 353 releases ([`0968632`](https://github.com/JLRoper/agent-worktree-gui/commit/0968632c4e8f14c0133256d3cdb42894d1ddabc4))

### Other

- chore: 1.43.5 — the version this landing carries ([`cf6b52e`](https://github.com/JLRoper/agent-worktree-gui/commit/cf6b52e68d45b31b99ee9f51f8352fd291978b96))

## v1.43.4 — 2026-11-06 · 4 commits

[`53c8f4e`](https://github.com/JLRoper/agent-worktree-gui/commit/53c8f4e419ac729b560836f149bb76008ebc5335) · [compare v1.43.3...v1.43.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.3...v1.43.4)

### Fixed

- fix: the flow card's height follows its drawing, and nothing at the tile top is cut ([`61652bf`](https://github.com/JLRoper/agent-worktree-gui/commit/61652bf18540b6d9fbbfed54e0282d927e400362))

### Docs & tests

- docs: the landing record names both driver defects and the six red tests ([`a301ab6`](https://github.com/JLRoper/agent-worktree-gui/commit/a301ab6b4f756cf68f0aaf6f7c6739df5cab1a80))
- docs: render the changelog — 352 releases ([`6469f59`](https://github.com/JLRoper/agent-worktree-gui/commit/6469f59188db77beace4cd0fb8f4c9d5ef16097f))

### Other

- chore: 1.43.4 - the version this landing carries ([`53c8f4e`](https://github.com/JLRoper/agent-worktree-gui/commit/53c8f4e419ac729b560836f149bb76008ebc5335))

## v1.43.3 — 2026-11-06 · 2 commits

[`b1e293f`](https://github.com/JLRoper/agent-worktree-gui/commit/b1e293f8f9f16823b07328389e5fb4c8f30bdac2) · [compare v1.43.2...v1.43.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.2...v1.43.3)

### Fixed

- fix: a stage run settles on its own thread, and a gate is asked again each round ([`2474319`](https://github.com/JLRoper/agent-worktree-gui/commit/2474319fd6d8e235916acf26c0fae4ba5ab53ce3))

### Other

- chore: 1.43.3 — the version this landing carries ([`b1e293f`](https://github.com/JLRoper/agent-worktree-gui/commit/b1e293f8f9f16823b07328389e5fb4c8f30bdac2))

## v1.43.2 — 2026-11-06 · 3 commits

[`99bae7e`](https://github.com/JLRoper/agent-worktree-gui/commit/99bae7e28edb941666d098c565a52fd235012aa1) · [compare v1.43.1...v1.43.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.1...v1.43.2)

### Docs & tests

- docs: render the changelog — 350 releases ([`e1ed037`](https://github.com/JLRoper/agent-worktree-gui/commit/e1ed037c98fbf4d8063cba5740474a7ac9b6ed60))

### Other

- Stop a second press from answering a question or a permission twice ([`1c3be5a`](https://github.com/JLRoper/agent-worktree-gui/commit/1c3be5a13d481c48b7ef9386d4f3a560de4aa889))
- chore: 1.43.2 — the version this landing carries ([`99bae7e`](https://github.com/JLRoper/agent-worktree-gui/commit/99bae7e28edb941666d098c565a52fd235012aa1))

## v1.43.1 — 2026-11-06 · 5 commits

[`3b97f69`](https://github.com/JLRoper/agent-worktree-gui/commit/3b97f691b1acb8697c74f70f81fa125fe5ebaa88) · [compare v1.43.0...v1.43.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.43.0...v1.43.1)

### Fixed

- fix: the gateway's unknown_execution replaces the session instead of ending the turn ([`34b52a9`](https://github.com/JLRoper/agent-worktree-gui/commit/34b52a95a5daccb3332d40e33abad555abc0401a))

### Docs & tests

- docs: render the changelog — 349 releases ([`047ad82`](https://github.com/JLRoper/agent-worktree-gui/commit/047ad82acb9348e189ffac368c7d5ec823d77af2))
- test: the fence is answered with a new session, on all three assistant sessions ([`8756144`](https://github.com/JLRoper/agent-worktree-gui/commit/87561448356ce5696ab37952d78985630af3dc12))
- docs: the landing of the session replacement - six turns, two mechanisms, the proof ([`bc904cb`](https://github.com/JLRoper/agent-worktree-gui/commit/bc904cbdf668bf1f0d108a8300ab4fa89c1bbfe2))

### Other

- chore: 1.43.1 — the version this landing carries ([`3b97f69`](https://github.com/JLRoper/agent-worktree-gui/commit/3b97f691b1acb8697c74f70f81fa125fe5ebaa88))

## v1.43.0 — 2026-11-06 · 2 commits

[`d80c1e4`](https://github.com/JLRoper/agent-worktree-gui/commit/d80c1e4b8bef8a3a8ed1403c4619169df24e7cc3) · [compare v1.42.1...v1.43.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.42.1...v1.43.0)

### Added

- feat: the queue opens at its newest 20 tasks, with Load 50 more ([`d80c1e4`](https://github.com/JLRoper/agent-worktree-gui/commit/d80c1e4b8bef8a3a8ed1403c4619169df24e7cc3))

### Docs & tests

- docs: render the changelog — 348 releases ([`7e0c5b7`](https://github.com/JLRoper/agent-worktree-gui/commit/7e0c5b774765f8537ced05b92be910233e81bf55))

## v1.42.1 — 2026-11-06 · 4 commits

[`181456c`](https://github.com/JLRoper/agent-worktree-gui/commit/181456c6bac760196f9e2fcde6ea7855a8d47031) · [compare v1.41.2...v1.42.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.41.2...v1.42.1)

### Fixed

- fix: a round's artifact is the file that round wrote, not the first path that sorts ([`1f4be17`](https://github.com/JLRoper/agent-worktree-gui/commit/1f4be173b8eb0a349ee8dbabeb3c6f7e17f79f53))

### Docs & tests

- docs: the report names its tree relative to the repository ([`a2217fd`](https://github.com/JLRoper/agent-worktree-gui/commit/a2217fd8bed1169edb7bf6feb2a0b88ed723fdcd))
- docs: render the changelog - 347 releases ([`b48afc0`](https://github.com/JLRoper/agent-worktree-gui/commit/b48afc078e0f95792cc736e95888d62eddb114aa))

### Other

- chore: 1.42.1 - the version this landing carries ([`181456c`](https://github.com/JLRoper/agent-worktree-gui/commit/181456c6bac760196f9e2fcde6ea7855a8d47031))

## v1.41.2 — 2026-11-06 · 9 commits

[`3405a78`](https://github.com/JLRoper/agent-worktree-gui/commit/3405a78a94d0f917a40857daccff045eb3b41301) · [compare v1.41.1...v1.41.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.41.1...v1.41.2)

### Docs & tests

- docs: render the changelog — 346 releases ([`b0e7981`](https://github.com/JLRoper/agent-worktree-gui/commit/b0e79812025cc102e6a35f1ed9bf559ed6bee57b))
- docs: a failed stage run reads as failed on its pipeline row ([`81fb6b6`](https://github.com/JLRoper/agent-worktree-gui/commit/81fb6b6b5ef72cace6ce19583eb3a4b08d63f730))
- docs: the ping-pong run log closes with the hand-off state ([`7b41af2`](https://github.com/JLRoper/agent-worktree-gui/commit/7b41af2edd7649618fd51a96f35c37a30641a94f))
- docs: the critique refuses the draft on four bad citations and one missing actor ([`4bb7819`](https://github.com/JLRoper/agent-worktree-gui/commit/4bb78193981a33e91e5c8252f9f0a72e87589e20))
- docs: the ping-pong log closes with the push and the number it did not spend ([`c9361b7`](https://github.com/JLRoper/agent-worktree-gui/commit/c9361b72bc645ed51f602837e0bdc5875df7c529))
- docs: the critique counts the sentence it says is clipped ([`723a802`](https://github.com/JLRoper/agent-worktree-gui/commit/723a802d83b7c65d5fbadf4fc2ea7dae8f944860))
- docs: the round report reads both rows and refuses the hand-off ([`0774aac`](https://github.com/JLRoper/agent-worktree-gui/commit/0774aacd89afe2fee80f2bc5e7a1b293f71025d9))
- docs: the report dates its gate reading to the commit it measured ([`76b8507`](https://github.com/JLRoper/agent-worktree-gui/commit/76b85073c368fd00347f4376b8adb797a23e1a76))

### Other

- chore: 1.41.2 - the version this landing carries ([`3405a78`](https://github.com/JLRoper/agent-worktree-gui/commit/3405a78a94d0f917a40857daccff045eb3b41301))

## v1.41.1 — 2026-11-06 · 4 commits

[`db8a9bf`](https://github.com/JLRoper/agent-worktree-gui/commit/db8a9bfcdfbb8538c91e722fcdc280f7e4fc0db2) · [compare v1.41.0...v1.41.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.41.0...v1.41.1)

### Docs & tests

- docs: the landing of the stage hold - the rebase, the gates, the three named red tests ([`28f57a0`](https://github.com/JLRoper/agent-worktree-gui/commit/28f57a0cc342d39d4ffe61c3a03434ee68716a2f))
- docs: render the changelog — 345 releases ([`c28111e`](https://github.com/JLRoper/agent-worktree-gui/commit/c28111e09fbd262a2ae08c8cd523103eeb00c9ef))
- docs: measure the board's refresh loop, the modal and the forced layout ([`90c352c`](https://github.com/JLRoper/agent-worktree-gui/commit/90c352cfc4eafeb1640e30b23187b074954a0b40))

### Other

- chore: 1.41.1 — the version this landing carries ([`db8a9bf`](https://github.com/JLRoper/agent-worktree-gui/commit/db8a9bfcdfbb8538c91e722fcdc280f7e4fc0db2))

## v1.41.0 — 2026-11-06 · 7 commits

[`0e820ff`](https://github.com/JLRoper/agent-worktree-gui/commit/0e820ffdab0da56f5d5ad8c3bb0f233d3f9ff7ec) · [compare v1.40.1...v1.41.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.40.1...v1.41.0)

### Added

- feat: a stage's run is held in the panel's wait book, and the timer advances it ([`a40372d`](https://github.com/JLRoper/agent-worktree-gui/commit/a40372dcbc7693c565054a0a05ffc280404ee48a))

### Docs & tests

- docs: render the changelog — 344 releases ([`9573d85`](https://github.com/JLRoper/agent-worktree-gui/commit/9573d852c25ac2e97b0c346355f138750555e61e))
- docs: re-render the pipeline map at 1.40.1 ([`9dabb00`](https://github.com/JLRoper/agent-worktree-gui/commit/9dabb0044a6862b32308e0fd10b351ff6b3c3996))
- test: the hold is written by the cut, kept while the run lives, and spent exactly once ([`b505bff`](https://github.com/JLRoper/agent-worktree-gui/commit/b505bffe9788ace636f83867f9fd52a08ffa4f8c))
- test: the walk gate carries a timer walk, and a restart mid-wait ([`6c55c8b`](https://github.com/JLRoper/agent-worktree-gui/commit/6c55c8bff3813245bbd091405f99c19df9588680))
- docs: the second kind of wait - the stage's own run ([`afb7b0b`](https://github.com/JLRoper/agent-worktree-gui/commit/afb7b0bb0b105e7dee6e7f3d9abb2d9adb86eaf5))

### Other

- chore: 1.41.0 - the version this landing carries ([`0e820ff`](https://github.com/JLRoper/agent-worktree-gui/commit/0e820ffdab0da56f5d5ad8c3bb0f233d3f9ff7ec))

## v1.40.1 — 2026-11-06 · 5 commits

[`0be4c06`](https://github.com/JLRoper/agent-worktree-gui/commit/0be4c06c4b54007888da864ec91b755fbea174b3) · [compare v1.40.0...v1.40.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.40.0...v1.40.1)

### Fixed

- fix: a stuck bundle scan cannot wedge the UI, and one silence is one quiet alert ([`3cdbe0c`](https://github.com/JLRoper/agent-worktree-gui/commit/3cdbe0c4798ee2a44d241100c804fe066bdad784))

### Docs & tests

- docs: the pipeline map names the commit it was rendered from ([`ad89ade`](https://github.com/JLRoper/agent-worktree-gui/commit/ad89ade512b7aea0ef71ec1aa9c1f2795a76207d))
- docs: render the changelog — 343 releases ([`af37152`](https://github.com/JLRoper/agent-worktree-gui/commit/af371528601ba658656fe412931546513bf92407))
- docs: name the audit's scratch folder relatively, not as a path on one machine ([`57efb74`](https://github.com/JLRoper/agent-worktree-gui/commit/57efb747bd929e4dceb3f6213f2ac12d9a76b32d))

### Other

- chore: 1.40.1 — the version this landing carries ([`0be4c06`](https://github.com/JLRoper/agent-worktree-gui/commit/0be4c06c4b54007888da864ec91b755fbea174b3))

## v1.40.0 — 2026-11-06 · 4 commits

[`9774a03`](https://github.com/JLRoper/agent-worktree-gui/commit/9774a03eb160dcaa84903297e2042417ccdb7645) · [compare v1.38.0...v1.40.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.38.0...v1.40.0)

### Added

- feat: every rendered report ends with a provenance card ([`a9089b0`](https://github.com/JLRoper/agent-worktree-gui/commit/a9089b01455ca39fefa8d0c12d9d58ecc5d38f46))

### Fixed

- fix: the perf audit's own paths are recorded, so the push gate can pass ([`0706653`](https://github.com/JLRoper/agent-worktree-gui/commit/07066538eacbb04ce91763c65a69a4aa62afcbfa))

### Docs & tests

- docs: render the changelog — 342 releases ([`8e4f203`](https://github.com/JLRoper/agent-worktree-gui/commit/8e4f203b8f417df0a51f27b695755ec5d114aa64))

### Other

- chore: 1.40.0 - the version this landing carries ([`9774a03`](https://github.com/JLRoper/agent-worktree-gui/commit/9774a03eb160dcaa84903297e2042417ccdb7645))

## v1.38.0 — 2026-11-06 · 5 commits

[`342cb6b`](https://github.com/JLRoper/agent-worktree-gui/commit/342cb6b9bb54ff1a53e3cd6796a2eaef5a0a43f8) · [compare v1.36.2...v1.38.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.36.2...v1.38.0)

### Added

- feat: the pipeline-flow card drags, resizes, and wraps its stages instead of clipping them ([`74eda59`](https://github.com/JLRoper/agent-worktree-gui/commit/74eda59cf7917c3254c38269bc2d0f1194e9c036))

### Fixed

- fix: never replace a session that has a live turn on it ([`9078bb9`](https://github.com/JLRoper/agent-worktree-gui/commit/9078bb9e3c1bd305d853e8924803916d70f64d4b))

### Docs & tests

- docs: render the changelog — 341 releases ([`b00c76e`](https://github.com/JLRoper/agent-worktree-gui/commit/b00c76e76b414d9758ac3f9927817e72bc87ba9e))
- docs: audit why the panel's backend answers in seconds ([`9fb230d`](https://github.com/JLRoper/agent-worktree-gui/commit/9fb230d787fafb0c9aa6edbd633301d87b479890))

### Other

- chore: 1.38.0 - the version this landing carries ([`342cb6b`](https://github.com/JLRoper/agent-worktree-gui/commit/342cb6b9bb54ff1a53e3cd6796a2eaef5a0a43f8))

## v1.36.2 — 2026-11-05 · 2 commits

[`d570692`](https://github.com/JLRoper/agent-worktree-gui/commit/d57069283ac161bda954bc32a57d276e64cf2781) · [compare v1.36.1...v1.36.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.36.1...v1.36.2)

### Fixed

- fix: a repair turn opens a new session instead of continuing a lost one ([`d570692`](https://github.com/JLRoper/agent-worktree-gui/commit/d57069283ac161bda954bc32a57d276e64cf2781))

### Docs & tests

- docs: render the changelog — 340 releases ([`3ab0427`](https://github.com/JLRoper/agent-worktree-gui/commit/3ab0427edbc61f17aee1730aef29928e80a340f7))

## v1.36.1 — 2026-11-06 · 5 commits

[`6a237d9`](https://github.com/JLRoper/agent-worktree-gui/commit/6a237d9432fee43ac1ec3e2b072a89304ed41f9f) · [compare v1.36.0...v1.36.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.36.0...v1.36.1)

### Fixed

- fix: the ticket watch sets its exit code instead of calling process.exit() ([`3e16fb3`](https://github.com/JLRoper/agent-worktree-gui/commit/3e16fb321a6620813daf2e3d8fb4fe53b52a70e4))
- fix: the watch list tells a taken baseline from a ticket with no comments ([`dbcb7ce`](https://github.com/JLRoper/agent-worktree-gui/commit/dbcb7ce1d56937193fc5e0cda15dec564f4c7a04))
- fix: both folder heads stay on screen in a fully collapsed window ([`a66f956`](https://github.com/JLRoper/agent-worktree-gui/commit/a66f95676307b00589cc07996216fecb916cd53b))

### Docs & tests

- docs: render the changelog — 339 releases ([`16bdaad`](https://github.com/JLRoper/agent-worktree-gui/commit/16bdaad58f4506b5531a8e905fdd396e774d30c6))

### Other

- chore: 1.36.1 - the version this landing carries ([`6a237d9`](https://github.com/JLRoper/agent-worktree-gui/commit/6a237d9432fee43ac1ec3e2b072a89304ed41f9f))

## v1.36.0 — 2026-11-06 · 3 commits

[`7947205`](https://github.com/JLRoper/agent-worktree-gui/commit/7947205bf994beee3444940e6d7c49554d9329bf) · [compare v1.35.1...v1.36.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.35.1...v1.36.0)

### Added

- feat: the ticket watch - a per-assistant list, three movement classes, one wake door ([`e24a551`](https://github.com/JLRoper/agent-worktree-gui/commit/e24a55113d5ee7ab21ea36811bb301b0bf027421))
- feat: the ticket watch reports movement only and wakes the agent to judge it ([`f70527f`](https://github.com/JLRoper/agent-worktree-gui/commit/f70527fffc3259d35635a5dc9384d0374ec93c45))

### Other

- chore: 1.36.0 - the version this landing carries ([`7947205`](https://github.com/JLRoper/agent-worktree-gui/commit/7947205bf994beee3444940e6d7c49554d9329bf))

## v1.35.1 — 2026-11-06 · 4 commits

[`d591c90`](https://github.com/JLRoper/agent-worktree-gui/commit/d591c90f7c63c6edb554b200457fdbf9711721bb) · [compare v1.34.0...v1.35.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.34.0...v1.35.1)

### Added

- feat: an assistant is renamed from its own Settings ([`aac4ab0`](https://github.com/JLRoper/agent-worktree-gui/commit/aac4ab01522e57af8a55f4f912e25e967dfc9d9d))

### Docs & tests

- docs: render the changelog — 337 releases ([`ee1bb35`](https://github.com/JLRoper/agent-worktree-gui/commit/ee1bb353617129afde4e0e5872bf5c0681c0afa8))
- docs: front-end CPU and time-waste audit of app.js and assistant.js ([`bf7332a`](https://github.com/JLRoper/agent-worktree-gui/commit/bf7332a460eab6f9cfa893abe319c6dbe4ee2331))

### Other

- chore: 1.35.1 - the version this landing carries ([`d591c90`](https://github.com/JLRoper/agent-worktree-gui/commit/d591c90f7c63c6edb554b200457fdbf9711721bb))

## v1.34.0 — 2026-11-05 · 5 commits

[`cf5bf58`](https://github.com/JLRoper/agent-worktree-gui/commit/cf5bf582a1eff4125333bf56e80e8a464f67009d) · [compare v1.32.6...v1.34.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.6...v1.34.0)

### Docs & tests

- docs: how a version bump is chosen, declared, and lost by lanes ([`ad05dea`](https://github.com/JLRoper/agent-worktree-gui/commit/ad05dea4a4d1467aeb82591a23fc40d05824d0c3))
- docs: render the changelog — 336 releases ([`1ab80bd`](https://github.com/JLRoper/agent-worktree-gui/commit/1ab80bdd298149a60f157e119de484d72a4d134e))
- docs: 48h version forensics — 62 red landings, 55 batched releases, 4 unlanded tags ([`e4db6d8`](https://github.com/JLRoper/agent-worktree-gui/commit/e4db6d8e2324ece8898d740d8995f62e68ec02bc))
- docs: what the four version gates refuse, and the one command each incident would have met ([`9147cee`](https://github.com/JLRoper/agent-worktree-gui/commit/9147cee6749c31f7a3acbe2b04f90725b77c1c0b))

### Other

- assistant: the EXITED chip on a queue card re-attaches its assistant ([`cf5bf58`](https://github.com/JLRoper/agent-worktree-gui/commit/cf5bf582a1eff4125333bf56e80e8a464f67009d))

## v1.32.6 — 2026-11-05 · 9 commits

[`1812594`](https://github.com/JLRoper/agent-worktree-gui/commit/1812594ec393f288d8c24b25fe91c4bf162cc0eb) · [compare v1.32.4...v1.32.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.4...v1.32.6)

### Fixed

- fix: the push-setting writer names a project, not its folder ([`6199350`](https://github.com/JLRoper/agent-worktree-gui/commit/6199350ac4e186af8a4ea1b8a661e46bc700aa07))

### Docs & tests

- docs: render the changelog — 335 releases ([`e06e119`](https://github.com/JLRoper/agent-worktree-gui/commit/e06e119ccbaac269e9a05b1fd7e9708690721997))
- docs: trace every version point in the panel's own automation ([`6910deb`](https://github.com/JLRoper/agent-worktree-gui/commit/6910deb073b6fa9e1d49813d51fa16f8f622e09f))
- docs: record the gate's own refusal in the lane E trace ([`d7ee126`](https://github.com/JLRoper/agent-worktree-gui/commit/d7ee126a796f3655328ea1ea3ba292a7007add5f))
- docs: the version and tag sentences a careful worker can obey into a wrong version ([`9b2dd48`](https://github.com/JLRoper/agent-worktree-gui/commit/9b2dd48435cf43e3d5390b4c2ef40a71f1288852))
- docs: the version gate's own refusal, quoted from this lane's first push ([`f61739f`](https://github.com/JLRoper/agent-worktree-gui/commit/f61739f9bc446d7c225add556d8a11b992791618))
- docs: explain the stale changelog and the panel's boot-frozen version ([`1c68bf6`](https://github.com/JLRoper/agent-worktree-gui/commit/1c68bf6d5ef44ecda9be167fbcaafa08a8767873))
- docs: five outside designs, and the three that fit here ([`0cbea81`](https://github.com/JLRoper/agent-worktree-gui/commit/0cbea81293abc82c92b12c775bae09b7be766396))

### Other

- chore: 1.32.6 — the version this landing carries ([`1812594`](https://github.com/JLRoper/agent-worktree-gui/commit/1812594ec393f288d8c24b25fe91c4bf162cc0eb))

## v1.32.5 — 2026-11-05 · 8 commits

[`c777f5d`](https://github.com/JLRoper/agent-worktree-gui/commit/c777f5d6e15df6ac6de23999970bffcb43f569f8) · [compare v1.32.4...v1.32.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.4...v1.32.5)

### Docs & tests

- docs: render the changelog — 335 releases ([`e06e119`](https://github.com/JLRoper/agent-worktree-gui/commit/e06e119ccbaac269e9a05b1fd7e9708690721997))
- docs: trace every version point in the panel's own automation ([`6910deb`](https://github.com/JLRoper/agent-worktree-gui/commit/6910deb073b6fa9e1d49813d51fa16f8f622e09f))
- docs: record the gate's own refusal in the lane E trace ([`d7ee126`](https://github.com/JLRoper/agent-worktree-gui/commit/d7ee126a796f3655328ea1ea3ba292a7007add5f))
- docs: the version and tag sentences a careful worker can obey into a wrong version ([`9b2dd48`](https://github.com/JLRoper/agent-worktree-gui/commit/9b2dd48435cf43e3d5390b4c2ef40a71f1288852))
- docs: the version gate's own refusal, quoted from this lane's first push ([`f61739f`](https://github.com/JLRoper/agent-worktree-gui/commit/f61739f9bc446d7c225add556d8a11b992791618))
- docs: explain the stale changelog and the panel's boot-frozen version ([`1c68bf6`](https://github.com/JLRoper/agent-worktree-gui/commit/1c68bf6d5ef44ecda9be167fbcaafa08a8767873))
- docs: a gateway restart fences only the sessions that were executing, and nothing clears them ([`212d474`](https://github.com/JLRoper/agent-worktree-gui/commit/212d47447596d426ee2c4cb45e5bb9383bf17c9f))

### Other

- chore: 1.32.5 — the version this landing carries ([`c777f5d`](https://github.com/JLRoper/agent-worktree-gui/commit/c777f5d6e15df6ac6de23999970bffcb43f569f8))

## v1.32.4 — 2026-11-05 · 4 commits

[`3dfeb3a`](https://github.com/JLRoper/agent-worktree-gui/commit/3dfeb3a55086af6147ec5cfe532a3d3fc6164277) · [compare v1.32.1...v1.32.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.1...v1.32.4)

### Docs & tests

- docs: v1.30.4 is anchored at main's release commit ([`603617b`](https://github.com/JLRoper/agent-worktree-gui/commit/603617b0296c4f75b5fef9005fe26ec7b41fdc80))
- docs: render the changelog — 334 releases ([`f6f0c2f`](https://github.com/JLRoper/agent-worktree-gui/commit/f6f0c2f118f0bff36f3e37598b958c068a5634d5))
- docs: parallel lanes and one version number — 51 duplicate declarations measured, four options costed ([`82e0d17`](https://github.com/JLRoper/agent-worktree-gui/commit/82e0d17c1a10aee9545631c5c3f7c604000345d6))

### Other

- chore: 1.32.4 — the version this landing carries ([`3dfeb3a`](https://github.com/JLRoper/agent-worktree-gui/commit/3dfeb3a55086af6147ec5cfe532a3d3fc6164277))

## v1.32.3 — 2026-11-05 · 4 commits

[`ea15bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/ea15bb1de2cba3740f01929f8ca3951766576c58) · [compare v1.32.1...v1.32.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.1...v1.32.3)

### Docs & tests

- docs: v1.30.4 is anchored at main's release commit ([`603617b`](https://github.com/JLRoper/agent-worktree-gui/commit/603617b0296c4f75b5fef9005fe26ec7b41fdc80))
- docs: render the changelog — 334 releases ([`f6f0c2f`](https://github.com/JLRoper/agent-worktree-gui/commit/f6f0c2f118f0bff36f3e37598b958c068a5634d5))
- docs: three places still say config.json is tracked by git ([`61d3cd9`](https://github.com/JLRoper/agent-worktree-gui/commit/61d3cd96fb7ab4a6547b295aaf63e6f8368864b5))

### Other

- chore: 1.32.3 — the version this landing carries ([`ea15bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/ea15bb1de2cba3740f01929f8ca3951766576c58))

## v1.32.1 — 2026-11-05 · 3 commits

[`9465787`](https://github.com/JLRoper/agent-worktree-gui/commit/946578704c0cae579ba25eed91ca74bb50164be6) · [compare v1.32.0...v1.32.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.32.0...v1.32.1)

### Docs & tests

- docs: render the changelog — 333 releases ([`3fe86f1`](https://github.com/JLRoper/agent-worktree-gui/commit/3fe86f158df1e9db1bbf811f169f389ca320a332))

### Other

- chore: config.json is the reader's own file, not the repo's ([`3ae7223`](https://github.com/JLRoper/agent-worktree-gui/commit/3ae72238d33a58c0b707df9314a8de22079800c0))
- chore: 1.32.1 — the version this landing carries ([`9465787`](https://github.com/JLRoper/agent-worktree-gui/commit/946578704c0cae579ba25eed91ca74bb50164be6))

## v1.32.0 — 2026-11-05 · 3 commits

[`9123e8c`](https://github.com/JLRoper/agent-worktree-gui/commit/9123e8c770fb8e74fa0899b6f9926675a03c4fc7) · [compare v1.31.0...v1.32.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.31.0...v1.32.0)

### Added

- feat: the map is reachable from the panel's pipeline surfaces ([`5d9e559`](https://github.com/JLRoper/agent-worktree-gui/commit/5d9e559e385fef37c5424ead4869d9b5189021ad))

### Docs & tests

- docs: render the changelog — 332 releases ([`2fedacf`](https://github.com/JLRoper/agent-worktree-gui/commit/2fedacf15fb363ff33e18be7fc4eb16e2c9fc44c))

### Other

- chore: 1.32.0 — the version this landing carries ([`9123e8c`](https://github.com/JLRoper/agent-worktree-gui/commit/9123e8c770fb8e74fa0899b6f9926675a03c4fc7))

## v1.31.0 — 2026-11-05 · 3 commits

[`15c1040`](https://github.com/JLRoper/agent-worktree-gui/commit/15c10407750d56987d7533f602cbb8c2ad62d502) · [compare v1.30.6...v1.31.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.6...v1.31.0)

### Added

- feat: the assistant's Settings picks its role and restarts its turn context ([`f732c51`](https://github.com/JLRoper/agent-worktree-gui/commit/f732c5102c29d8374cd8858500b745221993c428))

### Docs & tests

- docs: render the changelog — 331 releases ([`60d8818`](https://github.com/JLRoper/agent-worktree-gui/commit/60d8818c84905a7fc28186cc076412364bdf58d7))

### Other

- chore: 1.31.0 — the version this landing carries ([`15c1040`](https://github.com/JLRoper/agent-worktree-gui/commit/15c10407750d56987d7533f602cbb8c2ad62d502))

## v1.30.6 — 2026-11-05 · 2 commits

[`b326a2f`](https://github.com/JLRoper/agent-worktree-gui/commit/b326a2f4034e008f210819bc13622310a1afa67d) · [compare v1.30.5...v1.30.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.5...v1.30.6)

### Fixed

- fix: the panel's chrome is not text, and its console still is ([`37f06d8`](https://github.com/JLRoper/agent-worktree-gui/commit/37f06d8b45a83d3c43833b162bbb2ecf25601888))

### Other

- chore: 1.30.6 — the version this landing carries ([`b326a2f`](https://github.com/JLRoper/agent-worktree-gui/commit/b326a2f4034e008f210819bc13622310a1afa67d))

## v1.30.5 — 2026-11-05 · 1 commit

[`a1421c0`](https://github.com/JLRoper/agent-worktree-gui/commit/a1421c002888beb5cc92b1342a6f99a8f266a0f8) · [compare v1.30.4...v1.30.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.4...v1.30.5)

### Fixed

- fix: the two push selects ride the remote-mapping row, not their own band ([`a1421c0`](https://github.com/JLRoper/agent-worktree-gui/commit/a1421c002888beb5cc92b1342a6f99a8f266a0f8))

## v1.30.4 — 2026-11-05 · 3 commits

[`3db5e28`](https://github.com/JLRoper/agent-worktree-gui/commit/3db5e284b2c39385bb05e6675f92b5f9f39f08b3) · [compare v1.30.3...v1.30.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.3...v1.30.4)

### Docs & tests

- docs: render the changelog — 328 releases ([`208620a`](https://github.com/JLRoper/agent-worktree-gui/commit/208620a5dadb1432eac3bfb00e5d04b3f43b656f))

### Other

- settings: optym-integration-multi asks before a new branch is pushed ([`222a0b5`](https://github.com/JLRoper/agent-worktree-gui/commit/222a0b500a383591d5d950cf31d75c454fadf149))
- chore: 1.30.4 — the version this landing carries ([`3db5e28`](https://github.com/JLRoper/agent-worktree-gui/commit/3db5e284b2c39385bb05e6675f92b5f9f39f08b3))

## v1.30.3 — 2026-11-05 · 2 commits

[`811799c`](https://github.com/JLRoper/agent-worktree-gui/commit/811799c671ee14ecedb69f52fedee9e0689b3793) · [compare v1.30.2...v1.30.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.2...v1.30.3)

### Fixed

- fix: a restored run is asked about before it is written off ([`b7225f1`](https://github.com/JLRoper/agent-worktree-gui/commit/b7225f1824a2afd7ee1d96fbd3b1b3956ae2eefe))

### Other

- chore: 1.30.3 — the version this landing carries ([`811799c`](https://github.com/JLRoper/agent-worktree-gui/commit/811799c671ee14ecedb69f52fedee9e0689b3793))

## v1.30.2 — 2026-11-05 · 4 commits

[`c1bba49`](https://github.com/JLRoper/agent-worktree-gui/commit/c1bba49a65d974efbd5af0fa737d338e40565800) · [compare v1.30.0...v1.30.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.30.0...v1.30.2)

### Fixed

- fix: the version-tag gate reads the tag's own commit before calling it an orphan ([`b0e2dc9`](https://github.com/JLRoper/agent-worktree-gui/commit/b0e2dc9870701858f467362ef2c30073854601da))

### Docs & tests

- docs: render the changelog — 326 releases ([`588ed19`](https://github.com/JLRoper/agent-worktree-gui/commit/588ed19b2b6fa155d7960a1ed4d1601b00195b77))
- docs: the v1.28.0 orphan was a pre-landing anchor — PR #445 rewrote its commit and the tag moved 41 s later ([`6056a1a`](https://github.com/JLRoper/agent-worktree-gui/commit/6056a1a9a686575e514d58d559f7b4121c677ee8))

### Other

- chore: 1.30.2 — the version this landing carries ([`c1bba49`](https://github.com/JLRoper/agent-worktree-gui/commit/c1bba49a65d974efbd5af0fa737d338e40565800))

## v1.30.0 — 2026-11-05 · 3 commits

[`1bb76d6`](https://github.com/JLRoper/agent-worktree-gui/commit/1bb76d62a1d661f41794fa121c6a9b95dcf1ea6e) · [compare v1.29.0...v1.30.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.29.0...v1.30.0)

### Added

- feat: the map draws every pipeline the bundle file ships ([`05bb1fb`](https://github.com/JLRoper/agent-worktree-gui/commit/05bb1fb52fe6440474776f854a2d0cddd3ccd9a5))

### Docs & tests

- docs: render the changelog — 325 releases ([`cea25cc`](https://github.com/JLRoper/agent-worktree-gui/commit/cea25cc32cebc2301ef954901a64c1e0a37b7880))

### Other

- chore: 1.30.0 — the version this landing carries ([`1bb76d6`](https://github.com/JLRoper/agent-worktree-gui/commit/1bb76d62a1d661f41794fa121c6a9b95dcf1ea6e))

## v1.29.0 — 2026-11-05 · 5 commits

[`9155646`](https://github.com/JLRoper/agent-worktree-gui/commit/915564611155c77a843afe1fe9b5cdc7e863a279) · [compare v1.28.3...v1.29.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.28.3...v1.29.0)

### Added

- feat: the worktrees sub-tab is one card per project ([`8bae3f8`](https://github.com/JLRoper/agent-worktree-gui/commit/8bae3f869789c1d786d36d733ad57e4530915216))

### Docs & tests

- test: the walk fixture names no folder on the machine that wrote it ([`8f64942`](https://github.com/JLRoper/agent-worktree-gui/commit/8f64942cba18d6bc45857c86337e0f660aee2a91))
- docs: render the changelog — 324 releases ([`1e61686`](https://github.com/JLRoper/agent-worktree-gui/commit/1e61686748192e33d2839f1606cf9bb321a6d23e))
- test: the worktrees pane's fold, reload and tree press, driven in a browser ([`af16822`](https://github.com/JLRoper/agent-worktree-gui/commit/af16822fad40311bb41dcb2f50f804c9d4665625))

### Other

- chore: 1.29.0 — the version this landing carries ([`9155646`](https://github.com/JLRoper/agent-worktree-gui/commit/915564611155c77a843afe1fe9b5cdc7e863a279))

## v1.28.3 — 2026-11-05 · 6 commits

[`caebf19`](https://github.com/JLRoper/agent-worktree-gui/commit/caebf19467a7ea65e0d6aa67146138e82e3a79c3) · [compare v1.28.2...v1.28.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.28.2...v1.28.3)

### Fixed

- fix: a row left queued over a settled stage advances, instead of running that stage again ([`7e97af4`](https://github.com/JLRoper/agent-worktree-gui/commit/7e97af428d2fb1e9ec7855cd9cecf32675405d47))

### Docs & tests

- docs: the backlog record names the tip it landed on, and the third move under the walk ([`86072cf`](https://github.com/JLRoper/agent-worktree-gui/commit/86072cf267d3e58215c2064acac8febfe02b8c65))
- docs: render the changelog — 322 releases ([`5849647`](https://github.com/JLRoper/agent-worktree-gui/commit/5849647cbfa2bdf921ee413c7d5361c9158fb4ab))
- docs: route the 24-stage POC-breaking rounds through the panel's executor ([`f983a9f`](https://github.com/JLRoper/agent-worktree-gui/commit/f983a9f3b86dc58f0c0c6cdc90e5537cbb08a09a))
- docs: the report says what it measured, not that it measured everything ([`7d4f875`](https://github.com/JLRoper/agent-worktree-gui/commit/7d4f8757c11761b439c4e3ad3fb4c60af4492d3e))

### Other

- chore: 1.28.3 — the version this landing carries ([`caebf19`](https://github.com/JLRoper/agent-worktree-gui/commit/caebf19467a7ea65e0d6aa67146138e82e3a79c3))

## v1.28.2 — 2026-11-05 · 2 commits

[`942f86d`](https://github.com/JLRoper/agent-worktree-gui/commit/942f86df8a058f0e4548e6db22f91e567b3f4ed5) · [compare v1.28.1...v1.28.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.28.1...v1.28.2)

### Docs & tests

- test: two scan folders are two cards, folding and unfolding on their own ([`122dba2`](https://github.com/JLRoper/agent-worktree-gui/commit/122dba27cb5616afa1c99bd051e765ff81d3c4ab))

### Other

- chore: 1.28.2 — the version this landing carries ([`942f86d`](https://github.com/JLRoper/agent-worktree-gui/commit/942f86df8a058f0e4548e6db22f91e567b3f4ed5))

## v1.28.1 — 2026-11-05 · 3 commits

[`72feecd`](https://github.com/JLRoper/agent-worktree-gui/commit/72feecdd3d051095db282d388494fc0587d7768d) · [compare v1.28.0...v1.28.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.28.0...v1.28.1)

### Docs & tests

- test: wait for the board to settle before the push-control gate reads it ([`f7e8d1f`](https://github.com/JLRoper/agent-worktree-gui/commit/f7e8d1ffc5216107694e247e6c164667e568fc5f))
- docs: the unlanded worktree backlog — 13 rows walked, 2 landed, 11 retired ([`26780fa`](https://github.com/JLRoper/agent-worktree-gui/commit/26780fa657ad35990427ea05e745916daf07015c))

### Other

- chore: 1.28.1 — the version this landing carries ([`72feecd`](https://github.com/JLRoper/agent-worktree-gui/commit/72feecdd3d051095db282d388494fc0587d7768d))

## v1.28.0 — 2026-11-05 · 3 commits

[`600fbc4`](https://github.com/JLRoper/agent-worktree-gui/commit/600fbc4640cb39c477301df5914acbe79ec5c5c3) · [compare v1.27.1...v1.28.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.27.1...v1.28.0)

### Added

- feat: two four-way push controls, per project and per remote repository ([`a2cc658`](https://github.com/JLRoper/agent-worktree-gui/commit/a2cc65833202419b386174ba09b7cc3c97b99922))

### Docs & tests

- docs: render the changelog — 320 releases ([`79ec3f3`](https://github.com/JLRoper/agent-worktree-gui/commit/79ec3f346e7a6909df6ce49a863721204cc50dc5))

### Other

- chore: 1.28.0 — the version this landing carries ([`600fbc4`](https://github.com/JLRoper/agent-worktree-gui/commit/600fbc4640cb39c477301df5914acbe79ec5c5c3))

## v1.27.1 — 2026-11-05 · 5 commits

[`dfae827`](https://github.com/JLRoper/agent-worktree-gui/commit/dfae827e8ac3333fad31ec3c72e98651a2fcd0b4) · [compare v1.27.0...v1.27.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.27.0...v1.27.1)

### Fixed

- fix: the capture ledger names its paths relatively, so the repo's own gate passes ([`3efbb93`](https://github.com/JLRoper/agent-worktree-gui/commit/3efbb9330c3d97f62273f7932ffccb4d7d1436cf))

### Docs & tests

- docs: render the changelog — 319 releases ([`2ffb933`](https://github.com/JLRoper/agent-worktree-gui/commit/2ffb933d4085119ff061f85867f6a09c6c744567))
- docs: four frames of the settings pipeline tabs, and the harness that takes them ([`8f98628`](https://github.com/JLRoper/agent-worktree-gui/commit/8f98628277ffae815049cf909fb026c1be2ea5e4))
- docs: say which frames a re-run reproduces byte for byte ([`2d1b1e5`](https://github.com/JLRoper/agent-worktree-gui/commit/2d1b1e5303db280a7431ff4f4e4559bf46a6efaa))

### Other

- chore: 1.27.1 — the version this landing carries ([`dfae827`](https://github.com/JLRoper/agent-worktree-gui/commit/dfae827e8ac3333fad31ec3c72e98651a2fcd0b4))

## v1.27.0 — 2026-11-05 · 3 commits

[`7703350`](https://github.com/JLRoper/agent-worktree-gui/commit/77033508e01ee6e991dee221760476d0bf690bc8) · [compare v1.26.0...v1.27.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.26.0...v1.27.0)

### Fixed

- fix: a first visit is handed nothing, and a converged loop ends at its verdict ([`b469dd9`](https://github.com/JLRoper/agent-worktree-gui/commit/b469dd9ecd17b88d185d2c9ed91ff2e9d14774e6))

### Docs & tests

- docs: render the changelog — 318 releases ([`54a6223`](https://github.com/JLRoper/agent-worktree-gui/commit/54a6223fe6a50947d8cee701b71f09f97bd695a3))

### Other

- chore: 1.27.0 — the version this landing carries ([`7703350`](https://github.com/JLRoper/agent-worktree-gui/commit/77033508e01ee6e991dee221760476d0bf690bc8))

## v1.26.0 — 2026-11-05 · 3 commits

[`7cdebf2`](https://github.com/JLRoper/agent-worktree-gui/commit/7cdebf2e8e13628f460f8c3fd878aa47d513bee0) · [compare v1.24.1...v1.26.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.24.1...v1.26.0)

### Fixed

- fix: the DELIVERABLES list opens on screen at any zoom and is a window that drags and resizes ([`a8dbad8`](https://github.com/JLRoper/agent-worktree-gui/commit/a8dbad86f27c8746c7a6fdf18dd46adff8d801ca))

### Docs & tests

- docs: render the changelog — 317 releases ([`ff84177`](https://github.com/JLRoper/agent-worktree-gui/commit/ff8417726eef780cbda16dffdcf0fc9effec7d3b))

### Other

- chore: 1.26.0 — the version this landing carries (1.25.0 is held by wtgui/fix-the-two-driver-defec-72dda4) ([`7cdebf2`](https://github.com/JLRoper/agent-worktree-gui/commit/7cdebf2e8e13628f460f8c3fd878aa47d513bee0))

## v1.24.1 — 2026-11-05 · 3 commits

[`85d4a58`](https://github.com/JLRoper/agent-worktree-gui/commit/85d4a58977d03b90d41898b7e273693c2a5ddae5) · [compare v1.24.0...v1.24.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.24.0...v1.24.1)

### Fixed

- fix: a clarify answer to a dead run says so, and a zombie card settles on one sweep ([`ebca187`](https://github.com/JLRoper/agent-worktree-gui/commit/ebca187d2f3afaf3de1f7cdda1d1bbd5a6445327))

### Docs & tests

- docs: render the changelog — 316 releases ([`a914b97`](https://github.com/JLRoper/agent-worktree-gui/commit/a914b97bf45bdd0df45db7e745b3caef811d3293))

### Other

- chore: 1.24.1 — the version this landing carries ([`85d4a58`](https://github.com/JLRoper/agent-worktree-gui/commit/85d4a58977d03b90d41898b7e273693c2a5ddae5))

## v1.24.0 — 2026-11-05 · 3 commits

[`ef0c4c3`](https://github.com/JLRoper/agent-worktree-gui/commit/ef0c4c3cb253a536a7c01373d7aeabdf33ad7421) · [compare v1.23.2...v1.24.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.23.2...v1.24.0)

### Added

- feat: one tree per stage for a fan-out, and one merge to combine them ([`299bc8a`](https://github.com/JLRoper/agent-worktree-gui/commit/299bc8ad3f8b0dabd16e6cec88fda80d9fd48864))

### Docs & tests

- docs: render the changelog — 315 releases ([`9576985`](https://github.com/JLRoper/agent-worktree-gui/commit/95769855b66915297a872e4a5324e1fe69e287d6))

### Other

- chore: 1.24.0 — the version this landing carries ([`ef0c4c3`](https://github.com/JLRoper/agent-worktree-gui/commit/ef0c4c3cb253a536a7c01373d7aeabdf33ad7421))

## v1.23.2 — 2026-11-05 · 3 commits

[`6537c65`](https://github.com/JLRoper/agent-worktree-gui/commit/6537c6539ca38f35532fab0cab13b2285de2d835) · [compare v1.23.0...v1.23.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.23.0...v1.23.2)

### Fixed

- fix: add stage and remove stage repaint the rows they change ([`d3e8ea5`](https://github.com/JLRoper/agent-worktree-gui/commit/d3e8ea54cd435646c0d70b98d8298f95cd42af05))

### Docs & tests

- docs: render the changelog — 314 releases ([`8c93ed6`](https://github.com/JLRoper/agent-worktree-gui/commit/8c93ed66f17de9ccd93ef85f9f918c90ecb055df))

### Other

- chore: 1.23.2 — the version this landing carries ([`6537c65`](https://github.com/JLRoper/agent-worktree-gui/commit/6537c6539ca38f35532fab0cab13b2285de2d835))

## v1.23.0 — 2026-11-05 · 4 commits

[`5d8b1cf`](https://github.com/JLRoper/agent-worktree-gui/commit/5d8b1cf218dd8f142d8bce6a666d54e6d8694f32) · [compare v1.22.0...v1.23.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.22.0...v1.23.0)

### Added

- feat: the bundle ships several pipelines, and an import appends by id ([`9e16975`](https://github.com/JLRoper/agent-worktree-gui/commit/9e169753867921b3aacae3af2f12f41ef386c4ec))

### Docs & tests

- test: prove the bundle's several pipelines and its appending import end to end ([`444c4e3`](https://github.com/JLRoper/agent-worktree-gui/commit/444c4e3bc6ead05a29f62c9548d75ced47b0a070))

### Other

- Keep the new remotes test off this machine's folders ([`b275b1f`](https://github.com/JLRoper/agent-worktree-gui/commit/b275b1f5b81138050be1c6479e678bf2796aa33b))
- chore: 1.23.0 — the version this landing carries ([`5d8b1cf`](https://github.com/JLRoper/agent-worktree-gui/commit/5d8b1cf218dd8f142d8bce6a666d54e6d8694f32))

## v1.22.0 — 2026-11-05 · 3 commits

[`88664a8`](https://github.com/JLRoper/agent-worktree-gui/commit/88664a81b01dd117f93d5fd319c196bd3fde3f0f) · [compare v1.21.1...v1.22.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.21.1...v1.22.0)

### Docs & tests

- docs: render the changelog — 312 releases ([`e29fb7e`](https://github.com/JLRoper/agent-worktree-gui/commit/e29fb7eba346ebcc798f985386f94de84850a073))

### Other

- Give every remote its own allow-push-without-asking switch ([`cb512d2`](https://github.com/JLRoper/agent-worktree-gui/commit/cb512d2de097b56fca2882e9c7b38e14ca733387))
- chore: 1.22.0 — the version this landing carries ([`88664a8`](https://github.com/JLRoper/agent-worktree-gui/commit/88664a81b01dd117f93d5fd319c196bd3fde3f0f))

## v1.21.1 — 2026-11-05 · 2 commits

[`6263ccc`](https://github.com/JLRoper/agent-worktree-gui/commit/6263ccc0b1795533c0573c5a2a95fce5005e0b27) · [compare v1.21.0...v1.21.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.21.0...v1.21.1)

### Docs & tests

- docs: render the changelog — 311 releases ([`ce583ac`](https://github.com/JLRoper/agent-worktree-gui/commit/ce583ac66373121e15f6c3d17a302e9feeb41665))

### Other

- wtgui/capture the settings pip 66e947 (#437) ([`6263ccc`](https://github.com/JLRoper/agent-worktree-gui/commit/6263ccc0b1795533c0573c5a2a95fce5005e0b27))

## v1.21.0 — 2026-11-05 · 2 commits

[`9a14da6`](https://github.com/JLRoper/agent-worktree-gui/commit/9a14da6b51971bb48acbf5313d63cf94cb308944) · [compare v1.20.1...v1.21.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.20.1...v1.21.0)

### Added

- feat: pin a stage's handoff to its commit and blob, and refuse a moved branch ([`2fdeba9`](https://github.com/JLRoper/agent-worktree-gui/commit/2fdeba901518c08eed3faca667f7c33a8eca4e1a))

### Other

- chore: 1.21.0 — the version this landing carries ([`9a14da6`](https://github.com/JLRoper/agent-worktree-gui/commit/9a14da6b51971bb48acbf5313d63cf94cb308944))

## v1.20.1 — 2026-11-05 · 3 commits

[`0eaa68f`](https://github.com/JLRoper/agent-worktree-gui/commit/0eaa68f58744e21efa57b21f45e3ad0ead0fc796) · [compare v1.20.0...v1.20.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.20.0...v1.20.1)

### Fixed

- fix: the DELIVERABLES button holds its place, and a stale page says why it is dead ([`bd55ff6`](https://github.com/JLRoper/agent-worktree-gui/commit/bd55ff6810814d2efc19ee6bd9ca425bc2f5efff))

### Docs & tests

- docs: render the changelog — 309 releases ([`b116ec4`](https://github.com/JLRoper/agent-worktree-gui/commit/b116ec491a0175166983c8c49950ec7332249d54))

### Other

- chore: 1.20.1 — the version this landing carries ([`0eaa68f`](https://github.com/JLRoper/agent-worktree-gui/commit/0eaa68f58744e21efa57b21f45e3ad0ead0fc796))

## v1.20.0 — 2026-11-05 · 3 commits

[`2ee87e0`](https://github.com/JLRoper/agent-worktree-gui/commit/2ee87e0c1429bbfce8532a16c918642ebd060224) · [compare v1.19.1...v1.20.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.19.1...v1.20.0)

### Added

- feat: the flow draws the document's artifacts, and a stage run stores its inputs ([`c3af7d9`](https://github.com/JLRoper/agent-worktree-gui/commit/c3af7d926af9a3881776290ef7a63258af1fd7fd))

### Docs & tests

- docs: render the changelog — 308 releases ([`91b3430`](https://github.com/JLRoper/agent-worktree-gui/commit/91b34307c971acc7576dbba7bb4ed20d7b99d8f8))

### Other

- chore: 1.20.0 — the version this landing carries ([`2ee87e0`](https://github.com/JLRoper/agent-worktree-gui/commit/2ee87e0c1429bbfce8532a16c918642ebd060224))

## v1.19.1 — 2026-11-05 · 5 commits

[`5de8a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/5de8a5a05b9e73788f637fac2ca6a81f67fe4091) · [compare v1.19.0...v1.19.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.19.0...v1.19.1)

### Fixed

- fix: one route probe per build, even when six workers start at once ([`290d9b9`](https://github.com/JLRoper/agent-worktree-gui/commit/290d9b9ceab4edbdf5b4a559587a4862d9a77310))
- fix: the landing renders the changelog at the merged tip, in its own last step ([`a27a8a8`](https://github.com/JLRoper/agent-worktree-gui/commit/a27a8a8778c2dce7fb7347540dbffa2f1e18e01c))

### Docs & tests

- docs: render the changelog — 307 releases ([`cfe6b5b`](https://github.com/JLRoper/agent-worktree-gui/commit/cfe6b5b80a0f943b70fa7cc8378eaa4c0fafd239))
- docs: name the shas main carries in the 1.19.0 section ([`ecaff9e`](https://github.com/JLRoper/agent-worktree-gui/commit/ecaff9e03aceb41d33a469bfce307758b57f3d3f))

### Other

- chore: 1.19.1 — the version this landing carries ([`5de8a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/5de8a5a05b9e73788f637fac2ca6a81f67fe4091))

## v1.19.0 — 2026-11-05 · 6 commits

[`59ca5d3`](https://github.com/JLRoper/agent-worktree-gui/commit/59ca5d3b8d98dcd6d7f5ff47bb5f8c1366cd19e4) · [compare v1.18.3...v1.19.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.18.3...v1.19.0)

### Added

- feat: a stopped worker asks with clarify, and an unanswered question is asked again hourly ([`9ebdf5c`](https://github.com/JLRoper/agent-worktree-gui/commit/9ebdf5c8e433419d8d8b3006181286397a92405c))

### Docs & tests

- docs: render the changelog — 306 releases ([`45cea65`](https://github.com/JLRoper/agent-worktree-gui/commit/45cea654f9bb07e8c6d7e64a850f9ba3d1874365))
- docs: render the changelog — 306 releases ([`ec8baf0`](https://github.com/JLRoper/agent-worktree-gui/commit/ec8baf0ad673a5001166c1984fe1ff93f563b5a0))
- test: a parked question is asked again an hour later, on one entry ([`8ca4a2e`](https://github.com/JLRoper/agent-worktree-gui/commit/8ca4a2e0a3773f9eee8fe621df7680e043a21902))
- docs: the clarify route is proved on this box, and a question is asked again hourly ([`9e55b0c`](https://github.com/JLRoper/agent-worktree-gui/commit/9e55b0c9eb1edea1ba57fd7b44c220dff7e759e6))

### Other

- chore: 1.19.0 — the version this landing carries ([`59ca5d3`](https://github.com/JLRoper/agent-worktree-gui/commit/59ca5d3b8d98dcd6d7f5ff47bb5f8c1366cd19e4))

## v1.18.3 — 2026-11-05 · 4 commits

[`6b180b2`](https://github.com/JLRoper/agent-worktree-gui/commit/6b180b26ddd83275ed8cfabdb6d2ed524fee4341) · [compare v1.18.2...v1.18.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.18.2...v1.18.3)

### Fixed

- fix: refuse a second dispatch of one row and any spawn into a busy tree ([`01b1d40`](https://github.com/JLRoper/agent-worktree-gui/commit/01b1d402f7d2b6cd7ff03b939c266f91254541e7))

### Docs & tests

- docs: render the changelog — 305 releases ([`bafe473`](https://github.com/JLRoper/agent-worktree-gui/commit/bafe47379b714d3377af2afea7e28fd82a9b8144))
- docs: render the changelog — 305 releases ([`c6e16cd`](https://github.com/JLRoper/agent-worktree-gui/commit/c6e16cd1d98904235ace4b4a65f780d55badee96))

### Other

- chore: 1.18.3 — the version this landing carries ([`6b180b2`](https://github.com/JLRoper/agent-worktree-gui/commit/6b180b26ddd83275ed8cfabdb6d2ed524fee4341))

## v1.18.2 — 2026-11-05 · 5 commits

[`af73988`](https://github.com/JLRoper/agent-worktree-gui/commit/af73988f715c657b014628cb39c033fbf6f47135) · [compare v1.18.1...v1.18.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.18.1...v1.18.2)

### Docs & tests

- docs: render the changelog — 304 releases ([`d06b59c`](https://github.com/JLRoper/agent-worktree-gui/commit/d06b59c1d6239362308fdf9805c82476532bb5ae))
- test: the driver runs a three-stage pipeline end to end, twice ([`81d251f`](https://github.com/JLRoper/agent-worktree-gui/commit/81d251f1cf83b566febc15797303e30636f19d0b))
- docs: the round separates its evidence from the tester's commentary ([`d31831f`](https://github.com/JLRoper/agent-worktree-gui/commit/d31831f2dfc702468f895ba5dbe116d0f9e086ed))
- docs: the re-run's provenance is the ran window, not the minute it was read ([`ff6eff8`](https://github.com/JLRoper/agent-worktree-gui/commit/ff6eff885140a7f88b259be6e8e1d451ae8449ce))

### Other

- chore: 1.18.2 — the version this landing carries ([`af73988`](https://github.com/JLRoper/agent-worktree-gui/commit/af73988f715c657b014628cb39c033fbf6f47135))

## v1.18.1 — 2026-11-05 · 3 commits

[`32b4ae7`](https://github.com/JLRoper/agent-worktree-gui/commit/32b4ae72b0dce2244aacfc28632557cb86a00699) · [compare v1.18.0...v1.18.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.18.0...v1.18.1)

### Docs & tests

- docs: the changelog names v1.18.0 and the stage-run landing ([`d1f8df0`](https://github.com/JLRoper/agent-worktree-gui/commit/d1f8df0b294e9c88e94b059da10b1e5c94a9cdae))
- docs: the bridge restart that proved outbound and could not prove inbound ([`fec2d65`](https://github.com/JLRoper/agent-worktree-gui/commit/fec2d65c0479a6294ee6a9d0220c1a65649d7d0d))

### Other

- chore: 1.18.1 — the version this landing carries ([`32b4ae7`](https://github.com/JLRoper/agent-worktree-gui/commit/32b4ae72b0dce2244aacfc28632557cb86a00699))

## v1.18.0 — 2026-11-05 · 4 commits

[`8db9cf6`](https://github.com/JLRoper/agent-worktree-gui/commit/8db9cf609ba960c5cd0a48e604bca76f04a34a1c) · [compare v1.17.3...v1.18.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.17.3...v1.18.0)

### Added

- feat: a stage run has an identity, a tree and a decision a reader can follow ([`fa3c81d`](https://github.com/JLRoper/agent-worktree-gui/commit/fa3c81d9091d8b78847d60f56e501a5506cf645a))

### Docs & tests

- docs: render the changelog — 302 releases ([`7b8c02d`](https://github.com/JLRoper/agent-worktree-gui/commit/7b8c02dc1d2c67922d589f2f8ab90be6c83a9210))
- docs: render the changelog — 302 releases ([`f7abde0`](https://github.com/JLRoper/agent-worktree-gui/commit/f7abde05d4e2c409fa88b02850b341cb755cc568))

### Other

- chore: 1.18.0 — the version this landing carries ([`8db9cf6`](https://github.com/JLRoper/agent-worktree-gui/commit/8db9cf609ba960c5cd0a48e604bca76f04a34a1c))

## v1.17.3 — 2026-11-05 · 5 commits

[`2fc3315`](https://github.com/JLRoper/agent-worktree-gui/commit/2fc33152ec09acf8f9845e5780e978f697908b27) · [compare v1.17.2...v1.17.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.17.2...v1.17.3)

### Fixed

- fix: the gate measures the popover after the header settles ([`611b01e`](https://github.com/JLRoper/agent-worktree-gui/commit/611b01e9e295c56292245702f646a76b54d95b5a))

### Docs & tests

- docs: render the changelog — 301 releases ([`dd0b571`](https://github.com/JLRoper/agent-worktree-gui/commit/dd0b571bf17bdc4a8a1e7819f927fc726a66c08d))
- docs: render the changelog — 301 releases ([`bee96fa`](https://github.com/JLRoper/agent-worktree-gui/commit/bee96fa16347829e909438dbd8cbe4fa94c9846d))
- docs: the origin-main screenshot, and where it came from ([`23939ce`](https://github.com/JLRoper/agent-worktree-gui/commit/23939cec3dcd04c200e2090b70ccfc35e825ef16))

### Other

- chore: 1.17.3 — the version this landing carries ([`2fc3315`](https://github.com/JLRoper/agent-worktree-gui/commit/2fc33152ec09acf8f9845e5780e978f697908b27))

## v1.17.2 — 2026-11-05 · 4 commits

[`75dc3a8`](https://github.com/JLRoper/agent-worktree-gui/commit/75dc3a8e659b523af5215733a62b66a7cb8e5332) · [compare v1.17.1...v1.17.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.17.1...v1.17.2)

### Docs & tests

- docs: the proof reproduces against the panel, not a scratch script ([`dc5d4ca`](https://github.com/JLRoper/agent-worktree-gui/commit/dc5d4ca6983ef19b0e5954783fbff42f8ac3ee54))
- docs: render the changelog's missing v1.17.1 section ([`f30f6d2`](https://github.com/JLRoper/agent-worktree-gui/commit/f30f6d226aff9c13f86bef637de10237078218af))
- docs: the changelog lands with the bump, not after the merge ([`bb90adb`](https://github.com/JLRoper/agent-worktree-gui/commit/bb90adb32c6b74ef512156251df2c0fd7fc33d77))

### Other

- chore: 1.17.2 — the version this landing carries ([`75dc3a8`](https://github.com/JLRoper/agent-worktree-gui/commit/75dc3a8e659b523af5215733a62b66a7cb8e5332))

## v1.17.1 — 2026-11-05 · 6 commits

[`548b5f0`](https://github.com/JLRoper/agent-worktree-gui/commit/548b5f0875c269ebbf24026873d52ca3bfe35190) · [compare v1.17.0...v1.17.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.17.0...v1.17.1)

### Fixed

- fix: the capture ledger names the document by its file, not a machine folder ([`5859db3`](https://github.com/JLRoper/agent-worktree-gui/commit/5859db329449a4ceb4a1c81f431c73ce5e8121e6))
- fix: the row says what a 200 handler opened, and by which opener ([`7c9d924`](https://github.com/JLRoper/agent-worktree-gui/commit/7c9d924d0c269d1e40337e7a05e3bda9207bca5b))

### Docs & tests

- docs: each factory pipeline re-opened in the map, with the shots and the refusal ([`6a84dfd`](https://github.com/JLRoper/agent-worktree-gui/commit/6a84dfdb2ef425c2624781bda762be0d816e9be7))
- docs: render the changelog's missing v1.17.0 section ([`82b4d0f`](https://github.com/JLRoper/agent-worktree-gui/commit/82b4d0fa0f461397cc9b57c24415c610fdec0169))
- docs: the 200 handler's answer, measured on the live store ([`d24983a`](https://github.com/JLRoper/agent-worktree-gui/commit/d24983a3e8d66470af7baa417eb8e64138639668))

### Other

- chore: 1.17.1 — the version this landing carries ([`548b5f0`](https://github.com/JLRoper/agent-worktree-gui/commit/548b5f0875c269ebbf24026873d52ca3bfe35190))

## v1.17.0 — 2026-11-05 · 3 commits

[`77b0c15`](https://github.com/JLRoper/agent-worktree-gui/commit/77b0c15cbdbe86ba80846f8b1e0f49372d8320e3) · [compare v1.16.2...v1.17.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.16.2...v1.17.0)

### Added

- feat: an imported drawing prints its document id beside the sha256 ([`6843049`](https://github.com/JLRoper/agent-worktree-gui/commit/6843049b50713895f397953ae0c43cfb81552402))

### Docs & tests

- docs: the changelog names v1.16.2, and v1.16.0 names the shas main carries ([`a108774`](https://github.com/JLRoper/agent-worktree-gui/commit/a10877426ac9487bab72aee45aa3fad4fe9f78a9))

### Other

- chore: 1.17.0 — the version this landing carries ([`77b0c15`](https://github.com/JLRoper/agent-worktree-gui/commit/77b0c15cbdbe86ba80846f8b1e0f49372d8320e3))

## v1.16.2 — 2026-11-05 · 9 commits

[`e33ec71`](https://github.com/JLRoper/agent-worktree-gui/commit/e33ec71fc83e2251d6efebbea87942c2a057aae0) · [compare v1.16.0...v1.16.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.16.0...v1.16.2)

### Fixed

- fix: an assistant-to-assistant message is the assistant's, not the reader's ([`e2be569`](https://github.com/JLRoper/agent-worktree-gui/commit/e2be5697c49f85c2ea23629a1730395b71673dfc))

### Docs & tests

- docs: the report's transcript names a sandbox, not this machine's temp folder ([`3c55fc6`](https://github.com/JLRoper/agent-worktree-gui/commit/3c55fc6ed45e6486143c6ede83030110092284ab))
- docs: the changelog is rendered through v1.16.0 ([`48534d1`](https://github.com/JLRoper/agent-worktree-gui/commit/48534d1a92f70405d5a64f9a9caeb04815133c28))
- docs: the report names the branch it was proved on ([`1586ba0`](https://github.com/JLRoper/agent-worktree-gui/commit/1586ba08a45e01bfee55581d1baaf04909fc20c3))
- docs: the changelog follows the branch to v1.16.0 ([`a012fc7`](https://github.com/JLRoper/agent-worktree-gui/commit/a012fc71c7832e5a7052243dfbb8d0d5d7b05967))
- docs: the report names the proof, not a commit that a rebase will replace ([`ab54933`](https://github.com/JLRoper/agent-worktree-gui/commit/ab5493312050e948b30222ff0e89ac61b3dab818))
- docs: the changelog catches up again ([`5388de9`](https://github.com/JLRoper/agent-worktree-gui/commit/5388de9d3111e755a63cf9cc5f99a6e37b23b23c))
- docs: the DELIVERABLES popup's Open, judged by the live store ([`1ce1d7d`](https://github.com/JLRoper/agent-worktree-gui/commit/1ce1d7ddd014fe540ea51194568e50ad4a657ee5))

### Other

- chore: 1.16.2 — the version this landing carries ([`e33ec71`](https://github.com/JLRoper/agent-worktree-gui/commit/e33ec71fc83e2251d6efebbea87942c2a057aae0))

## v1.16.0 — 2026-11-05 · 3 commits

[`3072db9`](https://github.com/JLRoper/agent-worktree-gui/commit/3072db93572abbedb61d71083700b10998b3a7b9) · [compare v1.15.3...v1.16.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.15.3...v1.16.0)

### Added

- feat: the Assistant Director — a 20-minute cross-queue pass with two powers ([`4e4071d`](https://github.com/JLRoper/agent-worktree-gui/commit/4e4071d31dcac49351ce68bbb29c892aaa706f1c))

### Docs & tests

- docs: the Assistant Director's proof — the running panel, the tab and the suite ([`957c11a`](https://github.com/JLRoper/agent-worktree-gui/commit/957c11a2c638474b267e16cbebede295d7a5d5e3))

### Other

- chore: 1.16.0 — the version this landing carries ([`3072db9`](https://github.com/JLRoper/agent-worktree-gui/commit/3072db93572abbedb61d71083700b10998b3a7b9))

## v1.15.3 — 2026-11-05 · 2 commits

[`55f4f91`](https://github.com/JLRoper/agent-worktree-gui/commit/55f4f91c2c5f5590b19c6aafbfba8f4af70acc51) · [compare v1.15.2...v1.15.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.15.2...v1.15.3)

### Fixed

- fix: one folder spelled with doubled slashes is still one root ([`06f8695`](https://github.com/JLRoper/agent-worktree-gui/commit/06f8695f9fcf325a3fbf2cd76b0b5e870b653536))

### Other

- chore: 1.15.3 — the version this landing carries ([`55f4f91`](https://github.com/JLRoper/agent-worktree-gui/commit/55f4f91c2c5f5590b19c6aafbfba8f4af70acc51))

## v1.15.2 — 2026-11-05 · 4 commits

[`659d73e`](https://github.com/JLRoper/agent-worktree-gui/commit/659d73eb4e90451c160efef702dd963c708c8207) · [compare v1.15.1...v1.15.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.15.1...v1.15.2)

### Added

- feat: the settings name the folders the board scans, and each one is its own card ([`287deb3`](https://github.com/JLRoper/agent-worktree-gui/commit/287deb34958d5edf523ff64c696eff4655708701))

### Docs & tests

- test: the scan-roots route, its two refusals, the fallback and the per-folder card ([`d84e185`](https://github.com/JLRoper/agent-worktree-gui/commit/d84e1850be6242595dad23e04649f37f7f4cb695))

### Other

- chore: the new copy stays relative, and out of the collapse normaliser's slice ([`e76b4dc`](https://github.com/JLRoper/agent-worktree-gui/commit/e76b4dcb1289717911557cd3648651f27e68c6ef))
- chore: 1.15.2 — the version this landing carries ([`659d73e`](https://github.com/JLRoper/agent-worktree-gui/commit/659d73eb4e90451c160efef702dd963c708c8207))

## v1.15.1 — 2026-11-05 · 2 commits

[`bf39bb9`](https://github.com/JLRoper/agent-worktree-gui/commit/bf39bb98b22cf072948f69c2ca14bb3f24635510) · [compare v1.15.0...v1.15.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.15.0...v1.15.1)

### Docs & tests

- docs: design the stage run, the tree a loop-back reuses, and the park's record ([`f02c18c`](https://github.com/JLRoper/agent-worktree-gui/commit/f02c18c7be7ea509fa755a879d73da70a9e3adb5))

### Other

- chore: 1.15.1 — the version this landing carries ([`bf39bb9`](https://github.com/JLRoper/agent-worktree-gui/commit/bf39bb98b22cf072948f69c2ca14bb3f24635510))

## v1.15.0 — 2026-11-05 · 1 commit

[`3295fce`](https://github.com/JLRoper/agent-worktree-gui/commit/3295fcea374bbe0147d05cb6460f866d86cee1d2) · [compare v1.13.1...v1.15.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.13.1...v1.15.0)

### Added

- feat: the map draws a document it did not build, and names its source ([`3295fce`](https://github.com/JLRoper/agent-worktree-gui/commit/3295fcea374bbe0147d05cb6460f866d86cee1d2))

## v1.13.1 — 2026-11-05 · 4 commits

[`7a47b93`](https://github.com/JLRoper/agent-worktree-gui/commit/7a47b93e45faaf7e9fe25821a5f92647f2dbf7c3) · [compare v1.13.0...v1.13.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.13.0...v1.13.1)

### Added

- feat: the bridge obeys the panel policy and keeps its own reminders ([`05ddf0b`](https://github.com/JLRoper/agent-worktree-gui/commit/05ddf0bb5f5f841aef8cd8f6c8e90a48082d965f))

### Docs & tests

- test: the map's book layout is proved to fit, not only to draw ([`2b5e4e1`](https://github.com/JLRoper/agent-worktree-gui/commit/2b5e4e170f86d821c0f46ad7d39e9ec9fbfbced8))
- docs: the retirement — 93 trees retired and 14 kept by name ([`5b96f9a`](https://github.com/JLRoper/agent-worktree-gui/commit/5b96f9a53accf27831eb7d85ab5f1ad83cd41289))

### Other

- chore: 1.13.1 — the version this landing carries ([`7a47b93`](https://github.com/JLRoper/agent-worktree-gui/commit/7a47b93e45faaf7e9fe25821a5f92647f2dbf7c3))

## v1.13.0 — 2026-11-05 · 2 commits

[`d1489ca`](https://github.com/JLRoper/agent-worktree-gui/commit/d1489cab95424ce5f8cebab51ee25d802a840555) · [compare v1.12.10...v1.13.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.10...v1.13.0)

### Added

- feat: every panel pipeline, drawn as one page with roles and loop-backs ([`3977c67`](https://github.com/JLRoper/agent-worktree-gui/commit/3977c678986ebda42f8c95e95ed6ba3ca2ceb420))

### Other

- chore: 1.13.0 — the version this landing carries ([`d1489ca`](https://github.com/JLRoper/agent-worktree-gui/commit/d1489cab95424ce5f8cebab51ee25d802a840555))

## v1.12.10 — 2026-11-05 · 2 commits

[`c128747`](https://github.com/JLRoper/agent-worktree-gui/commit/c12874762f4a6f8104597b3c5771a00666058199) · [compare v1.12.9...v1.12.10](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.9...v1.12.10)

### Added

- feat: the Bridge tab shows connection, messages, policy and alerts ([`892ba2c`](https://github.com/JLRoper/agent-worktree-gui/commit/892ba2c3bc20c73d307485edfa25ef145ea96f22))

### Other

- chore: 1.12.10 — the version this landing carries ([`c128747`](https://github.com/JLRoper/agent-worktree-gui/commit/c12874762f4a6f8104597b3c5771a00666058199))

## v1.12.9 — 2026-11-04 · 3 commits

[`ea7dc4d`](https://github.com/JLRoper/agent-worktree-gui/commit/ea7dc4df98591ae20ea617dab03fbf9e4a29a318) · [compare v1.12.8...v1.12.9](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.8...v1.12.9)

### Docs & tests

- docs: the capture that decided the reset's fallback naming path ([`f280133`](https://github.com/JLRoper/agent-worktree-gui/commit/f280133a24bf646b173f8d579f6034443c31af3c))
- docs: the report names the shas origin/main carries, not the branch's ([`96172cd`](https://github.com/JLRoper/agent-worktree-gui/commit/96172cd0b508a3d67e8eaa74eaa33fc946f76d4f))

### Other

- chore: 1.12.9 — the version this landing carries ([`ea7dc4d`](https://github.com/JLRoper/agent-worktree-gui/commit/ea7dc4df98591ae20ea617dab03fbf9e4a29a318))

## v1.12.8 — 2026-11-04 · 2 commits

[`4534179`](https://github.com/JLRoper/agent-worktree-gui/commit/4534179eafae9616839f600a4e09a1a0450379b2) · [compare v1.12.7...v1.12.8](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.7...v1.12.8)

### Other

- The reset names an admission by the store's request id, verified against a GET ([`88f4d42`](https://github.com/JLRoper/agent-worktree-gui/commit/88f4d42e2865699bbc496247012cdab3f30d7049))
- chore: 1.12.8 — the version this landing carries ([`4534179`](https://github.com/JLRoper/agent-worktree-gui/commit/4534179eafae9616839f600a4e09a1a0450379b2))

## v1.12.7 — 2026-11-04 · 2 commits

[`06a083d`](https://github.com/JLRoper/agent-worktree-gui/commit/06a083db051c872bc85c0507cb5ae37d30d3e25c) · [compare v1.12.6...v1.12.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.6...v1.12.7)

### Other

- Kind chips narrow the DELIVERABLES list beside its search box ([`28783fb`](https://github.com/JLRoper/agent-worktree-gui/commit/28783fb3ae641e5b86e4123863300c3a5a88caf0))
- chore: 1.12.7 — the version this landing carries ([`06a083d`](https://github.com/JLRoper/agent-worktree-gui/commit/06a083db051c872bc85c0507cb5ae37d30d3e25c))

## v1.12.6 — 2026-11-04 · 2 commits

[`f9ce450`](https://github.com/JLRoper/agent-worktree-gui/commit/f9ce45013dc9a36b2a22e490d4436a1b39746a91) · [compare v1.12.5...v1.12.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.5...v1.12.6)

### Fixed

- fix: the approval card holds for the host's 600 s and answers inside it ([`5a33fdd`](https://github.com/JLRoper/agent-worktree-gui/commit/5a33fdd5a414ebb46b2dc25f911252b0c46950b6))

### Docs & tests

- docs: five free renderers measured, two demos, and mermaid recommended ([`f9ce450`](https://github.com/JLRoper/agent-worktree-gui/commit/f9ce45013dc9a36b2a22e490d4436a1b39746a91))

## v1.12.5 — 2026-11-04 · 2 commits

[`c325f7d`](https://github.com/JLRoper/agent-worktree-gui/commit/c325f7d67b2e749e43abcabfee6c566c95b3d973) · [compare v1.12.4...v1.12.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.4...v1.12.5)

### Docs & tests

- docs: the audit's ledger row is not a byte count ([`e068c5b`](https://github.com/JLRoper/agent-worktree-gui/commit/e068c5b95104198a0bfcdccec6c5bf2f066c25b0))

### Other

- chore: 1.12.5 — the version this landing carries ([`c325f7d`](https://github.com/JLRoper/agent-worktree-gui/commit/c325f7d67b2e749e43abcabfee6c566c95b3d973))

## v1.12.4 — 2026-11-04 · 5 commits

[`cfdb75b`](https://github.com/JLRoper/agent-worktree-gui/commit/cfdb75b8ba8bf37c6a161fd664fe8d80a8a7acd7) · [compare v1.12.3...v1.12.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.3...v1.12.4)

### Docs & tests

- docs: the reset proved against the live panel — three refusals, one honest gap ([`9eee525`](https://github.com/JLRoper/agent-worktree-gui/commit/9eee525f65bcbc5679266d3e0690e17b374a81cb))
- docs: render the changelog — 283 releases ([`9069f8d`](https://github.com/JLRoper/agent-worktree-gui/commit/9069f8df5b59fb12752345ae4b779d8ec8d1f55c))
- docs: the worktree audit — 103 trees judged by content, six worth recovering ([`5e84586`](https://github.com/JLRoper/agent-worktree-gui/commit/5e84586fa61abcf5ca64e3b186399b0f25d4d179))
- docs: the pipeline flow read at four lengths, with the capture that measures it ([`034334a`](https://github.com/JLRoper/agent-worktree-gui/commit/034334abda4f1d1724c599370c98c1014e871cd3))

### Other

- chore: 1.12.4 — the version this landing carries ([`cfdb75b`](https://github.com/JLRoper/agent-worktree-gui/commit/cfdb75b8ba8bf37c6a161fd664fe8d80a8a7acd7))

## v1.12.3 — 2026-11-04 · 3 commits

[`dc16bcc`](https://github.com/JLRoper/agent-worktree-gui/commit/dc16bccab190f16da02ac37e46a43f730b87c0c1) · [compare v1.12.2...v1.12.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.2...v1.12.3)

### Fixed

- fix: a queued reply carries its own attachments and sends exactly those ([`f05494d`](https://github.com/JLRoper/agent-worktree-gui/commit/f05494d369d49c3330028d5fb1d5d4eef109b919))

### Other

- Render the changelog for v1.12.0, v1.12.1 and v1.12.2 ([`d882d0c`](https://github.com/JLRoper/agent-worktree-gui/commit/d882d0c9d80d28f454048ae8d58bc5cef9dd1667))
- chore: 1.12.3 — the version this landing carries ([`dc16bcc`](https://github.com/JLRoper/agent-worktree-gui/commit/dc16bccab190f16da02ac37e46a43f730b87c0c1))

## v1.12.2 — 2026-11-04 · 2 commits

[`4651ace`](https://github.com/JLRoper/agent-worktree-gui/commit/4651ace711ccdf0db534aa345cfd55ba3f58faa7) · [compare v1.12.1...v1.12.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.1...v1.12.2)

### Added

- feat: the assistant reset's control — a dry run, then the five states ([`938649b`](https://github.com/JLRoper/agent-worktree-gui/commit/938649bc520a61fce0fb4556081466d1f96f57e5))

### Other

- chore: 1.12.2 — the version this landing carries ([`4651ace`](https://github.com/JLRoper/agent-worktree-gui/commit/4651ace711ccdf0db534aa345cfd55ba3f58faa7))

## v1.12.1 — 2026-11-04 · 1 commit

[`79e735b`](https://github.com/JLRoper/agent-worktree-gui/commit/79e735b990284b37ce8b7d770b065e7a432e77a8) · [compare v1.12.0...v1.12.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.12.0...v1.12.1)

### Changed

- refactor: the Matrix bridge moves into the repo as a module ([`79e735b`](https://github.com/JLRoper/agent-worktree-gui/commit/79e735b990284b37ce8b7d770b065e7a432e77a8))

## v1.12.0 — 2026-11-04 · 3 commits

[`07b8358`](https://github.com/JLRoper/agent-worktree-gui/commit/07b8358525a1faa62206a5efd3040649034df8a9) · [compare v1.11.3...v1.12.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.11.3...v1.12.0)

### Added

- feat: the assistant reset endpoint — dry run, both refusals, resolve-unknown from a fresh GET ([`ad9e502`](https://github.com/JLRoper/agent-worktree-gui/commit/ad9e50254fc1a0d6a322911a7b9c7ad4315d5b0a))

### Docs & tests

- test: the reset's dry run, both refusals and the fresh-GET resolve body ([`2bfa22b`](https://github.com/JLRoper/agent-worktree-gui/commit/2bfa22b55281830ff9bebbf781aaa4734c16a810))

### Other

- chore: 1.12.0 — the version this landing carries ([`07b8358`](https://github.com/JLRoper/agent-worktree-gui/commit/07b8358525a1faa62206a5efd3040649034df8a9))

## v1.11.3 — 2026-11-04 · 2 commits

[`23ba6d1`](https://github.com/JLRoper/agent-worktree-gui/commit/23ba6d1259a4387ca2cfd9a10ccb0174e4575b97) · [compare v1.11.2...v1.11.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.11.2...v1.11.3)

### Docs & tests

- docs: the assistant reset — clears, keeps, API, placement, failure modes ([`89c6fa6`](https://github.com/JLRoper/agent-worktree-gui/commit/89c6fa6ad1ad96145f83c572244206847206430f))

### Other

- chore: 1.11.3 — the version this landing carries ([`23ba6d1`](https://github.com/JLRoper/agent-worktree-gui/commit/23ba6d1259a4387ca2cfd9a10ccb0174e4575b97))

## v1.11.2 — 2026-11-04 · 2 commits

[`7679eca`](https://github.com/JLRoper/agent-worktree-gui/commit/7679eca730b2f612cee5b468633785eee69ba27c) · [compare v1.11.1...v1.11.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.11.1...v1.11.2)

### Docs & tests

- docs: correct the fence note's section references ([`9103880`](https://github.com/JLRoper/agent-worktree-gui/commit/9103880f96def9c3445b20879f2be9723e170a5a))

### Other

- chore: 1.11.2 — the version this landing carries ([`7679eca`](https://github.com/JLRoper/agent-worktree-gui/commit/7679eca730b2f612cee5b468633785eee69ba27c))

## v1.11.1 — 2026-11-04 · 3 commits

[`6353569`](https://github.com/JLRoper/agent-worktree-gui/commit/6353569a65d059f843f6ba2bc36c51bc8b1fe918) · [compare v1.11.0...v1.11.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.11.0...v1.11.1)

### Docs & tests

- docs: render the changelog — 276 releases ([`c341613`](https://github.com/JLRoper/agent-worktree-gui/commit/c3416136e9b4d4b61726e1d8cdbe01cb8636f0f7))
- docs: the session fence — the unknown status, the id map, the revived mismatch ([`67d3f8f`](https://github.com/JLRoper/agent-worktree-gui/commit/67d3f8f37b5711a72c421bf85fa32d43e6d19bae))

### Other

- chore: 1.11.1 — the version this landing carries ([`6353569`](https://github.com/JLRoper/agent-worktree-gui/commit/6353569a65d059f843f6ba2bc36c51bc8b1fe918))

## v1.11.0 — 2026-11-04 · 4 commits

[`70dce67`](https://github.com/JLRoper/agent-worktree-gui/commit/70dce67885aa43a7b22702a269f2b5d8b6005db2) · [compare v1.10.0...v1.11.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.10.0...v1.11.0)

### Added

- feat: the pipeline dialog pays for its drawing, not its chrome ([`c0d9dc3`](https://github.com/JLRoper/agent-worktree-gui/commit/c0d9dc3d0e184ea16e6dceed73ad8bc603918b04))

### Fixed

- fix: the dialog's ledger names the tree's folder, not a machine path ([`bb2e93a`](https://github.com/JLRoper/agent-worktree-gui/commit/bb2e93a6f5b8df4e5cfcb3755640ea8472bbfdda))

### Docs & tests

- docs: render the changelog — 275 releases ([`f19b615`](https://github.com/JLRoper/agent-worktree-gui/commit/f19b615a2d6ef6a9dba7374388b1cca8db26b833))

### Other

- chore: 1.11.0 — the version this landing carries ([`70dce67`](https://github.com/JLRoper/agent-worktree-gui/commit/70dce67885aa43a7b22702a269f2b5d8b6005db2))

## v1.10.0 — 2026-11-04 · 4 commits

[`9e145f2`](https://github.com/JLRoper/agent-worktree-gui/commit/9e145f2114b816c165fc670a65ae0358a8dab56c) · [compare v1.9.1...v1.10.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.9.1...v1.10.0)

### Added

- feat: the environment doctor — npm run doctor checks node, git, ssh, remote, port, gateway ([`c6fa5ed`](https://github.com/JLRoper/agent-worktree-gui/commit/c6fa5ed47bc6ccb7925b8dfd6dbb5d900a094399))

### Docs & tests

- test: the last two console slices read the page's two scripts ([`019ee58`](https://github.com/JLRoper/agent-worktree-gui/commit/019ee583c50b9105c4ebacc658cdfb7864764cc4))
- docs: render the changelog's v1.9.1 section ([`6891028`](https://github.com/JLRoper/agent-worktree-gui/commit/68910281defb76b761398d06559514f52801d875))

### Other

- chore: 1.10.0 — the version this landing carries ([`9e145f2`](https://github.com/JLRoper/agent-worktree-gui/commit/9e145f2114b816c165fc670a65ae0358a8dab56c))

## v1.9.1 — 2026-11-04 · 3 commits

[`6fc78bf`](https://github.com/JLRoper/agent-worktree-gui/commit/6fc78bf245ddf8f7ea03c782f8795fc07583365a) · [compare v1.9.0...v1.9.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.9.0...v1.9.1)

### Changed

- refactor: the client console moves to public/board/console.js ([`2aa56c6`](https://github.com/JLRoper/agent-worktree-gui/commit/2aa56c66f4c13acda7bb1cf395e5089f82f41b07))

### Docs & tests

- docs: render the changelog's missing v1.8.7 and v1.9.0 sections ([`c2a3d5b`](https://github.com/JLRoper/agent-worktree-gui/commit/c2a3d5b2a6e86303a7aae1dd711e79bb900763bf))

### Other

- chore: 1.9.1 — the version this landing carries ([`6fc78bf`](https://github.com/JLRoper/agent-worktree-gui/commit/6fc78bf245ddf8f7ea03c782f8795fc07583365a))

## v1.9.0 — 2026-11-04 · 2 commits

[`1c9eb24`](https://github.com/JLRoper/agent-worktree-gui/commit/1c9eb2469180266c842fc13416179b964a3e028f) · [compare v1.8.7...v1.9.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.7...v1.9.0)

### Other

- Refuse a commit that names a folder on the machine that wrote it ([`f30638f`](https://github.com/JLRoper/agent-worktree-gui/commit/f30638f9ad06895505a64a5c4a8ac2c5f21ceddc))
- chore: 1.9.0 — the version this landing carries ([`1c9eb24`](https://github.com/JLRoper/agent-worktree-gui/commit/1c9eb2469180266c842fc13416179b964a3e028f))

## v1.8.7 — 2026-11-04 · 3 commits

[`ae32ae5`](https://github.com/JLRoper/agent-worktree-gui/commit/ae32ae56d08a04856cf3951e8e57ae6758115a66) · [compare v1.8.6...v1.8.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.6...v1.8.7)

### Added

- feat: the DELIVERABLES button counts what arrived since the reader last looked ([`655e36a`](https://github.com/JLRoper/agent-worktree-gui/commit/655e36a7d87371713459eec1446335e9a0bedc12))

### Docs & tests

- docs: render the changelog's missing v1.8.6 section ([`7c7eb23`](https://github.com/JLRoper/agent-worktree-gui/commit/7c7eb238d734f7e9b7239a1254a7ec7d98b7941a))

### Other

- chore: 1.8.7 — the version this landing carries ([`ae32ae5`](https://github.com/JLRoper/agent-worktree-gui/commit/ae32ae56d08a04856cf3951e8e57ae6758115a66))

## v1.8.6 — 2026-11-04 · 5 commits

[`49b1176`](https://github.com/JLRoper/agent-worktree-gui/commit/49b117610258c33c6ed8e67c3b9e7fcae3efc1f5) · [compare v1.8.5...v1.8.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.5...v1.8.6)

### Fixed

- fix: the flow's type sizes and its scroller's padding ([`8639e40`](https://github.com/JLRoper/agent-worktree-gui/commit/8639e401ad92d6302acdf7cbd45d08bf893418a9))
- fix: the pipeline dialog is as wide as its drawing ([`2700930`](https://github.com/JLRoper/agent-worktree-gui/commit/270093040de12c7df87c5499de3d49221aeec3bb))

### Docs & tests

- docs: render the changelog — 270 releases ([`ec77f35`](https://github.com/JLRoper/agent-worktree-gui/commit/ec77f353b92c2c5cb972994288199a51c4d1aa9c))
- docs: the pipeline-dialog shape round, with the 1/2/7/13 shots at 1280 and 1824 ([`bb8c32a`](https://github.com/JLRoper/agent-worktree-gui/commit/bb8c32a3b0e837b88e3a295546631753ab11e0c7))

### Other

- chore: 1.8.6 — the version this branch lands on ([`49b1176`](https://github.com/JLRoper/agent-worktree-gui/commit/49b117610258c33c6ed8e67c3b9e7fcae3efc1f5))

## v1.8.5 — 2026-11-04 · 2 commits

[`3569b94`](https://github.com/JLRoper/agent-worktree-gui/commit/3569b9448af77fdaa56946d9cb9e5a3e39fc61e9) · [compare v1.8.4...v1.8.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.4...v1.8.5)

### Docs & tests

- docs: render the changelog — 269 releases ([`4f6c6c3`](https://github.com/JLRoper/agent-worktree-gui/commit/4f6c6c36ccce8ed804a2f9a912e21d900ed6c6eb))

### Other

- chore: 1.8.5 — the version this landing carries ([`3569b94`](https://github.com/JLRoper/agent-worktree-gui/commit/3569b9448af77fdaa56946d9cb9e5a3e39fc61e9))

## v1.8.4 — 2026-11-04 · 2 commits

[`fb8b63a`](https://github.com/JLRoper/agent-worktree-gui/commit/fb8b63a80170239254aac45c036963856b8b144b) · [compare v1.8.2...v1.8.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.2...v1.8.4)

### Fixed

- fix: the usability ledger names its tree relatively, not by one machine's path ([`7c17048`](https://github.com/JLRoper/agent-worktree-gui/commit/7c170485c1c9a67d74d1016bf5a177a33e608b5e))

### Other

- chore: 1.8.4 — the version this landing carries ([`fb8b63a`](https://github.com/JLRoper/agent-worktree-gui/commit/fb8b63a80170239254aac45c036963856b8b144b))

## v1.8.2 — 2026-11-04 · 2 commits

[`45e2bf0`](https://github.com/JLRoper/agent-worktree-gui/commit/45e2bf082de93bfd5fd7cc0977e09c0eae672720) · [compare v1.8.1...v1.8.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.1...v1.8.2)

### Docs & tests

- docs: restore the changelog's 1,477 links, lost by a render with no GitHub remote ([`9f16745`](https://github.com/JLRoper/agent-worktree-gui/commit/9f16745adc5d509164ac3c71f98d3c0f8b91c9e1))

### Other

- chore: 1.8.2 — the version this landing carries ([`45e2bf0`](https://github.com/JLRoper/agent-worktree-gui/commit/45e2bf082de93bfd5fd7cc0977e09c0eae672720))

## v1.8.1 — 2026-11-04 · 3 commits

[`f3c9c81`](https://github.com/JLRoper/agent-worktree-gui/commit/f3c9c81eec9332af9a99e005bc8af8b0a5ff6b20) · [compare v1.8.0...v1.8.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.8.0...v1.8.1)

### Fixed

- fix: the changelog resolves its links from any GitHub remote, and refuses a link-less render ([`7c11656`](https://github.com/JLRoper/agent-worktree-gui/commit/7c11656d701cf7e2d3f13017fc3d1173e8d9bd1d))

### Docs & tests

- docs: render the changelog — 266 releases ([`cb5f505`](https://github.com/JLRoper/agent-worktree-gui/commit/cb5f505bd9ebdb55784782b50b7fd9fb1ce42ed1))

### Other

- chore: 1.8.1 — the version this landing carries ([`f3c9c81`](https://github.com/JLRoper/agent-worktree-gui/commit/f3c9c81eec9332af9a99e005bc8af8b0a5ff6b20))

## v1.8.0 — 2026-11-04 · 3 commits

[`2704ce3`](https://github.com/JLRoper/agent-worktree-gui/commit/2704ce37753d2fae836e14f09bd6ae004deec878) · [compare v1.7.3...v1.8.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.7.3...v1.8.0)

### Added

- feat: picking a role loads its own charter, and the box asks before losing a draft ([`9a2793c`](https://github.com/JLRoper/agent-worktree-gui/commit/9a2793c2ba5d8f68169ee79dc39f24232d73ea32))

### Docs & tests

- docs: the picker's three constraints, proved with the sandbox shots ([`80f3cf1`](https://github.com/JLRoper/agent-worktree-gui/commit/80f3cf1850d50dc26b9781dd388dfbb6027ae3d5))

### Other

- chore: 1.8.0 — the version this landing carries ([`2704ce3`](https://github.com/JLRoper/agent-worktree-gui/commit/2704ce37753d2fae836e14f09bd6ae004deec878))

## v1.7.3 — 2026-11-04 · 2 commits

[`90004ad`](https://github.com/JLRoper/agent-worktree-gui/commit/90004addb8557b01e8fccfb61c7a95e9f966336b) · [compare v1.7.2...v1.7.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.7.2...v1.7.3)

### Docs & tests

- docs: render the changelog — 264 releases ([`896e78d`](https://github.com/JLRoper/agent-worktree-gui/commit/896e78dc01e78585d5c5c38924ca762113920380))

### Other

- chore: 1.7.3 — the version this landing carries ([`90004ad`](https://github.com/JLRoper/agent-worktree-gui/commit/90004addb8557b01e8fccfb61c7a95e9f966336b))

## v1.7.2 — 2026-11-04 · 2 commits

[`fd39414`](https://github.com/JLRoper/agent-worktree-gui/commit/fd394140fdc917375ea99c3fc7fb3f149c6034e7) · [compare v1.7.1...v1.7.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.7.1...v1.7.2)

### Fixed

- fix: a junctioned node_modules is unlinked before any worktree removal ([`a31d45f`](https://github.com/JLRoper/agent-worktree-gui/commit/a31d45fbc0ac0ff3f5298ae362d21834b44b063a))

### Other

- chore: 1.7.2 — the version this landing carries ([`fd39414`](https://github.com/JLRoper/agent-worktree-gui/commit/fd394140fdc917375ea99c3fc7fb3f149c6034e7))

## v1.7.1 — 2026-11-04 · 1 commit

[`81ad614`](https://github.com/JLRoper/agent-worktree-gui/commit/81ad61457751a849c86378dcdf4609ce7af61644) · [compare v1.7.0...v1.7.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.7.0...v1.7.1)

### Docs & tests

- docs: order the split into ten landable stages (#373) ([`81ad614`](https://github.com/JLRoper/agent-worktree-gui/commit/81ad61457751a849c86378dcdf4609ce7af61644))

## v1.7.0 — 2026-11-04 · 4 commits

[`6a3de29`](https://github.com/JLRoper/agent-worktree-gui/commit/6a3de29353607264c7fb41f95c8f75bd2e068659) · [compare v1.6.1...v1.7.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.6.1...v1.7.0)

### Added

- feat: the wave button behind a Cards switch, the pencil beside the name ([`64860c5`](https://github.com/JLRoper/agent-worktree-gui/commit/64860c5e265e8ea0acbf8502b5dc2e6511156a74))

### Docs & tests

- docs: render the changelog — 261 releases ([`35230cc`](https://github.com/JLRoper/agent-worktree-gui/commit/35230cce9291039e99dae0df612bb0048929aba3))
- docs: render the changelog — 261 releases ([`977635a`](https://github.com/JLRoper/agent-worktree-gui/commit/977635a60671b141e528f6de47b4c8eb0088631f))

### Other

- chore: 1.7.0 — the version this landing carries ([`6a3de29`](https://github.com/JLRoper/agent-worktree-gui/commit/6a3de29353607264c7fb41f95c8f75bd2e068659))

## v1.6.1 — 2026-11-04 · 3 commits

[`0507237`](https://github.com/JLRoper/agent-worktree-gui/commit/0507237f79e7c2bf74aa819ce1a5d9f1bda166d7) · [compare v1.6.0...v1.6.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.6.0...v1.6.1)

### Added

- feat: every deliverable card's Open opens it, and a refusal says why ([`bc2203c`](https://github.com/JLRoper/agent-worktree-gui/commit/bc2203cd9cdde5f0879ec5d3a5ee3948f719fe83))

### Docs & tests

- docs: render the changelog — 260 releases ([`f0b52a3`](https://github.com/JLRoper/agent-worktree-gui/commit/f0b52a3ba02ec4f717e2f1eb618dc745ee793979))

### Other

- chore: 1.6.1 — the version this landing carries ([`0507237`](https://github.com/JLRoper/agent-worktree-gui/commit/0507237f79e7c2bf74aa819ce1a5d9f1bda166d7))

## v1.6.0 — 2026-11-04 · 5 commits

[`eec5251`](https://github.com/JLRoper/agent-worktree-gui/commit/eec525149a485597863c5f8025574edd94ec75d0) · [compare v1.5.7...v1.6.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.7...v1.6.0)

### Added

- feat: the landing renders the changelog as its last step ([`4ba98d6`](https://github.com/JLRoper/agent-worktree-gui/commit/4ba98d6172284bd17a9c7501461317fd72082978))
- feat: the landing path runs land, and a base push with a stale changelog is refused ([`0bc3cf2`](https://github.com/JLRoper/agent-worktree-gui/commit/0bc3cf2273e8ce2db382ad031882826dad0c6e6f))

### Fixed

- fix: the land tool names a sha-only stale file, and its tests pin the case ([`edb25b3`](https://github.com/JLRoper/agent-worktree-gui/commit/edb25b30740dbc0eeb98a71934cbbbf5d2173332))

### Docs & tests

- docs: the landing's render, proven at 250 releases on main's own tip ([`cf922f4`](https://github.com/JLRoper/agent-worktree-gui/commit/cf922f4615a571e714bf0ab3440afa20294e7fd4))

### Other

- chore: 1.6.0 — the version this landing carries ([`eec5251`](https://github.com/JLRoper/agent-worktree-gui/commit/eec525149a485597863c5f8025574edd94ec75d0))

## v1.5.7 — 2026-11-04 · 1 commit

[`6be1978`](https://github.com/JLRoper/agent-worktree-gui/commit/6be197804cdd7d4a9d243d3c652ff1019cce3ebe) · [compare v1.5.6...v1.5.7](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.6...v1.5.7)

### Fixed

- fix: tag the commit that declared the version, never the ref's tip (#368) ([`6be1978`](https://github.com/JLRoper/agent-worktree-gui/commit/6be197804cdd7d4a9d243d3c652ff1019cce3ebe))

## v1.5.6 — 2026-11-04 · 3 commits

[`75ec220`](https://github.com/JLRoper/agent-worktree-gui/commit/75ec220506001ff79ad43e33f3ce064f5e9f0d2d) · [compare v1.5.5...v1.5.6](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.5...v1.5.6)

### Docs & tests

- docs: render the v1.5.5, v1.5.4 and v1.5.2 sections at this tip ([`92d5fcc`](https://github.com/JLRoper/agent-worktree-gui/commit/92d5fcc6e6c7f352262537932f9c605785d40c8a))
- docs: one entry point for the three split cuts, and the map reconciled ([`16ef146`](https://github.com/JLRoper/agent-worktree-gui/commit/16ef1462fc612a8a7de8f7a0e04d5fdad2d2d2ee))

### Other

- chore: 1.5.6 — the version this landing carries ([`75ec220`](https://github.com/JLRoper/agent-worktree-gui/commit/75ec220506001ff79ad43e33f3ce064f5e9f0d2d))

## v1.5.5 — 2026-11-04 · 2 commits

[`c7188bf`](https://github.com/JLRoper/agent-worktree-gui/commit/c7188bf20afd8bf7675841e40076794ea1c6bb07) · [compare v1.5.4...v1.5.5](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.4...v1.5.5)

### Docs & tests

- docs: the 1.4.2 usability ledger page, salvaged from PR #360 ([`1e8959c`](https://github.com/JLRoper/agent-worktree-gui/commit/1e8959cd21f8b69d5710a2dc4b986c17cb2eea31))

### Other

- chore: 1.5.5 — the version this landing carries ([`c7188bf`](https://github.com/JLRoper/agent-worktree-gui/commit/c7188bf20afd8bf7675841e40076794ea1c6bb07))

## v1.5.4 — 2026-11-04 · 2 commits

[`c9b8406`](https://github.com/JLRoper/agent-worktree-gui/commit/c9b8406f3f7a60886ec01ff93af5a27b7f522cdf) · [compare v1.5.2...v1.5.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.2...v1.5.4)

### Docs & tests

- docs: the round's report names the version this landing carries ([`8fea13c`](https://github.com/JLRoper/agent-worktree-gui/commit/8fea13c15e133bba8ce6051fb85720b0acbd3dd5))

### Other

- chore: 1.5.4 — the version this landing carries ([`c9b8406`](https://github.com/JLRoper/agent-worktree-gui/commit/c9b8406f3f7a60886ec01ff93af5a27b7f522cdf))

## v1.5.2 — 2026-11-04 · 4 commits

[`7ffd712`](https://github.com/JLRoper/agent-worktree-gui/commit/7ffd7125126464ae35d7b07b5b4cf05b3e2e876a) · [compare v1.5.0...v1.5.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.5.0...v1.5.2)

### Docs & tests

- docs: render the 1.5.0 section at the rebased tip ([`5234a3c`](https://github.com/JLRoper/agent-worktree-gui/commit/5234a3c90dcb50e015307db61e51dbe85503331c))
- docs: the flow chart against the studio, thirteen stages at three widths ([`86cb831`](https://github.com/JLRoper/agent-worktree-gui/commit/86cb831486761ab26f9e280debbd0006ca587c93))

### Other

- tools: capture the flow chart and the studio side by side ([`48a9030`](https://github.com/JLRoper/agent-worktree-gui/commit/48a90303ee558ff398547f41226ab6a86d34edd6))
- chore: 1.5.2 — the version this landing carries ([`7ffd712`](https://github.com/JLRoper/agent-worktree-gui/commit/7ffd7125126464ae35d7b07b5b4cf05b3e2e876a))

## v1.5.0 — 2026-11-04 · 3 commits

[`4209390`](https://github.com/JLRoper/agent-worktree-gui/commit/4209390f30e3101d88c8f073d7912a147528d576) · [compare v1.4.2...v1.5.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.4.2...v1.5.0)

### Added

- feat: Settings → Updates draws the checkout's own changelog ([`4209390`](https://github.com/JLRoper/agent-worktree-gui/commit/4209390f30e3101d88c8f073d7912a147528d576))

### Docs & tests

- docs: render the v1.4.2 and v1.4.1 sections against the commits the rebase merge carried ([`0972094`](https://github.com/JLRoper/agent-worktree-gui/commit/0972094ce18d23c5c168f0ac764609796ead1fe1))
- docs: record the #359 landing and what the round's ledger is ([`da49821`](https://github.com/JLRoper/agent-worktree-gui/commit/da4982116195908b141ca68e463fbc4d8bb1a7a5))

## v1.4.2 — 2026-11-04 · 2 commits

[`1e1c595`](https://github.com/JLRoper/agent-worktree-gui/commit/1e1c595b8ca75d6c039dbc277f309be86b357a5d) · [compare v1.4.1...v1.4.2](https://github.com/JLRoper/agent-worktree-gui/compare/v1.4.1...v1.4.2)

### Docs & tests

- docs: the pipeline flow, measured as a reader reads it ([`4ebc73c`](https://github.com/JLRoper/agent-worktree-gui/commit/4ebc73c8473d8e50e9879add382aaa4d50661e7c))

### Other

- chore: 1.4.2 — the version this landing carries ([`1e1c595`](https://github.com/JLRoper/agent-worktree-gui/commit/1e1c595b8ca75d6c039dbc277f309be86b357a5d))

## v1.4.1 — 2026-11-04 · 3 commits

[`6cd6426`](https://github.com/JLRoper/agent-worktree-gui/commit/6cd6426fe534a12e9a77e7e33b5d7c79103337f0) · [compare v1.4.0...v1.4.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.4.0...v1.4.1)

### Docs & tests

- docs: render the v1.4.0 section on main ([`e2358c5`](https://github.com/JLRoper/agent-worktree-gui/commit/e2358c5b28d6eacd163f0af88eed672a46dea0f3))
- docs: the module map that names a lane for every file ([`29809a8`](https://github.com/JLRoper/agent-worktree-gui/commit/29809a88523f6bcd2f778bf13af6420340bec0e3))

### Other

- chore: 1.4.1 — the version this landing carries ([`6cd6426`](https://github.com/JLRoper/agent-worktree-gui/commit/6cd6426fe534a12e9a77e7e33b5d7c79103337f0))

## v1.4.0 — 2026-11-04 · 5 commits

[`db8dc06`](https://github.com/JLRoper/agent-worktree-gui/commit/db8dc06328bc95252543e45f30f382e465424c78) · [compare v1.3.0...v1.4.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.3.0...v1.4.0)

### Added

- feat: each assistant owns its alerts, watches, messages and pad ([`d8068c0`](https://github.com/JLRoper/agent-worktree-gui/commit/d8068c046d8418bf75b05827a200d3c3a2d85318))

### Docs & tests

- test: pin the count's sentence, the fit control, and the fitted drawing ([`5cd412e`](https://github.com/JLRoper/agent-worktree-gui/commit/5cd412efbe0ecbe82ae765d3daadd3ca85c94771))
- test: the thirteen-stage case goes green on the fitted drawing, and the count is judged in both states ([`9a521e6`](https://github.com/JLRoper/agent-worktree-gui/commit/9a521e612787e0dd42abb690b37d058e04db8559))
- docs: the round's report, with the four shots that decided it ([`58ab40a`](https://github.com/JLRoper/agent-worktree-gui/commit/58ab40a5550218552b2de771e58aad01189174b8))

### Other

- chore: 1.4.0 — the version this landing carries ([`db8dc06`](https://github.com/JLRoper/agent-worktree-gui/commit/db8dc06328bc95252543e45f30f382e465424c78))

## v1.3.0 — 2026-11-04 · 2 commits

[`6ba1e85`](https://github.com/JLRoper/agent-worktree-gui/commit/6ba1e8571a0990a44d3fa414bf438c5595a6f494) · [compare v1.2.0...v1.3.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.2.0...v1.3.0)

### Added

- feat: thirteen stages fit the card, and the scroller says what it hides ([`6ba1e85`](https://github.com/JLRoper/agent-worktree-gui/commit/6ba1e8571a0990a44d3fa414bf438c5595a6f494))

### Docs & tests

- docs: render the v1.2.0 section on main ([`1b8b795`](https://github.com/JLRoper/agent-worktree-gui/commit/1b8b795682253956e029936956e3e63c0b452456))

## v1.2.0 — 2026-11-04 · 6 commits

[`a843641`](https://github.com/JLRoper/agent-worktree-gui/commit/a8436412c1db0f3017441fe1c3703cd02b19c326) · [compare v1.1.1...v1.2.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.1.1...v1.2.0)

### Added

- feat: every wait on a person goes out over the bridge that is already running ([`d4fe71a`](https://github.com/JLRoper/agent-worktree-gui/commit/d4fe71aa6726519fc7f58263aee7553bacb676c8))

### Docs & tests

- docs: render the 1.1.1 section on main ([`c404950`](https://github.com/JLRoper/agent-worktree-gui/commit/c404950c69dbcf660e5e512e01a193cd4b672f7c))
- docs: the round 5B report quotes the suite at the rebased tip ([`f00c0e0`](https://github.com/JLRoper/agent-worktree-gui/commit/f00c0e0cba5570eab1bbaec6505ba9df69aa25ff))
- docs: the v1.1.0 tag moves onto the commit that declares 1.1.0 ([`1a6c0a5`](https://github.com/JLRoper/agent-worktree-gui/commit/1a6c0a5e799d1961e65286115b3be5fac717c798))
- docs: retire the two orphan tags, and prove the gate green ([`be17bc6`](https://github.com/JLRoper/agent-worktree-gui/commit/be17bc6fcea7c1fa85c3f2a6d62d94bc40b4a55f))

### Other

- chore: 1.2.0 — the version this landing carries ([`a843641`](https://github.com/JLRoper/agent-worktree-gui/commit/a8436412c1db0f3017441fe1c3703cd02b19c326))

## v1.1.1 — 2026-11-04 · 6 commits

[`5116bd2`](https://github.com/JLRoper/agent-worktree-gui/commit/5116bd20e19b22683b8c9052380ae590559e6225) · [compare v1.1.0...v1.1.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.1.0...v1.1.1)

### Docs & tests

- docs: render the 1.1.0 section, cut by this landing ([`0e16e54`](https://github.com/JLRoper/agent-worktree-gui/commit/0e16e541e3972824f6bf9c67f0180afb3b984420))
- docs: render the 1.1.0 section against the commits the rebase merge carried ([`4073d27`](https://github.com/JLRoper/agent-worktree-gui/commit/4073d27170cf830c56a8050225f734b85f900fdf))

### Other

- The drawing fills its card, its words clear AA, and nothing hangs past the track ([`a83f05c`](https://github.com/JLRoper/agent-worktree-gui/commit/a83f05c81269c7e8fc90931707c3bf259ee106b3))
- A press on the flow's backdrop stops at the dialog ([`5afc1fe`](https://github.com/JLRoper/agent-worktree-gui/commit/5afc1fecda5dde8195e0579c80ba4fac882a6e08))
- The visual layer's round report, with the shots that decided it ([`4e31f79`](https://github.com/JLRoper/agent-worktree-gui/commit/4e31f7919e41264a84072674dce0f2ed93c9c619))
- chore: 1.1.1 — the version this landing carries ([`5116bd2`](https://github.com/JLRoper/agent-worktree-gui/commit/5116bd20e19b22683b8c9052380ae590559e6225))

## v1.1.0 — 2026-11-04 · 2 commits

[`d5b35eb`](https://github.com/JLRoper/agent-worktree-gui/commit/d5b35ebdcce609b3dc94064539f3f7d056681313) · [compare v1.0.4...v1.1.0](https://github.com/JLRoper/agent-worktree-gui/compare/v1.0.4...v1.1.0)

### Added

- feat: alerts get an owner — stamped at fire time, resolved from the thread, filed under a tab ([`8688a70`](https://github.com/JLRoper/agent-worktree-gui/commit/8688a707dfd4588e9627be28f9f7fae9c941ebe9))

### Other

- chore: 1.1.0 — the version this landing carries ([`d5b35eb`](https://github.com/JLRoper/agent-worktree-gui/commit/d5b35ebdcce609b3dc94064539f3f7d056681313))

## v1.0.4 — 2026-11-04 · 2 commits

[`4c0a52b`](https://github.com/JLRoper/agent-worktree-gui/commit/4c0a52b34fa2c9b1b8e851794b63f15d0536add4) · [compare v1.0.3...v1.0.4](https://github.com/JLRoper/agent-worktree-gui/compare/v1.0.3...v1.0.4)

### Other

- Make the drawing and the driver agree about which edge a stage leaves by ([`0ceaa22`](https://github.com/JLRoper/agent-worktree-gui/commit/0ceaa229ea5235a0f61bb3b2305ebd4dd3b7c388))
- chore: 1.0.4 — the version this landing carries ([`4c0a52b`](https://github.com/JLRoper/agent-worktree-gui/commit/4c0a52b34fa2c9b1b8e851794b63f15d0536add4))

## v1.0.3 — 2026-11-04 · 4 commits

[`5ea54e9`](https://github.com/JLRoper/agent-worktree-gui/commit/5ea54e9e088bfc349dfba1c513724b0a24d4bf97) · [compare v1.0.1...v1.0.3](https://github.com/JLRoper/agent-worktree-gui/compare/v1.0.1...v1.0.3)

### Changed

- style: the queue's three states read green / amber / red ([`53c03ea`](https://github.com/JLRoper/agent-worktree-gui/commit/53c03ea09fa2634c88af04d22331fa7fd6ad66a8))

### Docs & tests

- docs: render the 1.0.1 section, cut by this landing ([`0041b45`](https://github.com/JLRoper/agent-worktree-gui/commit/0041b452163d63d4267117e2f6dcce638e88fc34))
- docs: render the 1.0.1 section against the commits the rebase merge carried ([`6566499`](https://github.com/JLRoper/agent-worktree-gui/commit/656649968f526ce624b877d25793dad80cac53b0))

### Other

- chore: 1.0.3 — the version this landing carries ([`5ea54e9`](https://github.com/JLRoper/agent-worktree-gui/commit/5ea54e9e088bfc349dfba1c513724b0a24d4bf97))

## v1.0.1 — 2026-11-04 · 3 commits

[`0b0ff0b`](https://github.com/JLRoper/agent-worktree-gui/commit/0b0ff0b3446580dfee06eafdfa3e5c42a41a4c1d) · [compare v1.0.0...v1.0.1](https://github.com/JLRoper/agent-worktree-gui/compare/v1.0.0...v1.0.1)

### Added

- feat: each assistant owns its rules and its pad, and the message board names whose message is whose ([`3c8e36e`](https://github.com/JLRoper/agent-worktree-gui/commit/3c8e36e1d1932501411550a4d51d26bd2bb7e9ab))

### Other

- wip: per-assistant split in progress (notes file, pad routing, watch owners) ([`5d8e5d5`](https://github.com/JLRoper/agent-worktree-gui/commit/5d8e5d5cb3e1141da852aa7592a2e48c98da0ef8))
- chore: 1.0.1 — the version this landing carries ([`0b0ff0b`](https://github.com/JLRoper/agent-worktree-gui/commit/0b0ff0b3446580dfee06eafdfa3e5c42a41a4c1d))

## v1.0.0 — 2026-11-04 · 2 commits

[`e9d3d70`](https://github.com/JLRoper/agent-worktree-gui/commit/e9d3d7064bf91f530520c2f07c41481cafeb2f35) · [compare v0.115.0...v1.0.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.115.0...v1.0.0)

### Added

- feat!: the row's ✦ name-from-work path is gone; the ✎ leads the padlock ([`e9d3d70`](https://github.com/JLRoper/agent-worktree-gui/commit/e9d3d7064bf91f530520c2f07c41481cafeb2f35))

### Docs & tests

- docs: render the 0.115.0 and 0.114.1 sections, both missing at the tip ([`eca3bac`](https://github.com/JLRoper/agent-worktree-gui/commit/eca3bacf225f772160d221b3030a3d715f93eb13))

## v0.115.0 — 2026-11-04 · 4 commits

[`f108689`](https://github.com/JLRoper/agent-worktree-gui/commit/f108689aa6f7ea3d8ada8b80accf71c0625360de) · [compare v0.114.1...v0.115.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.114.1...v0.115.0)

### Added

- feat: the queue explainer is a lead and five labelled lines, and Settings ships one press away ([`254ad5c`](https://github.com/JLRoper/agent-worktree-gui/commit/254ad5c188313171716940118b7298e5111ecd68))

### Docs & tests

- docs: the plan names the base it is cut from — 0.114.0, and the flow block's last line ([`fe6613a`](https://github.com/JLRoper/agent-worktree-gui/commit/fe6613a20095a6ba25df78ca9cd594e6a222c8e5))
- docs: the render landed once and the duplicate closed, re-checked at 0.114.0 ([`49f6e4e`](https://github.com/JLRoper/agent-worktree-gui/commit/49f6e4e42203e57e9f767cad930b9f1d2138b42c))

### Other

- chore: 0.115.0 — the version this landing carries ([`f108689`](https://github.com/JLRoper/agent-worktree-gui/commit/f108689aa6f7ea3d8ada8b80accf71c0625360de))

## v0.114.1 — 2026-11-04 · 3 commits

[`698743f`](https://github.com/JLRoper/agent-worktree-gui/commit/698743f96fa9cd83a0a533c7e828f8d6e8759e0d) · [compare v0.114.0...v0.114.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.114.0...v0.114.1)

### Docs & tests

- docs: render the 0.114.0 and 0.113.0 sections, the two main had not rendered ([`97e6b86`](https://github.com/JLRoper/agent-worktree-gui/commit/97e6b86f166af7231a46f90b7a336484103a2d27))
- docs: plan the pipeline flow's integration, in the order the comparables justify ([`3326190`](https://github.com/JLRoper/agent-worktree-gui/commit/3326190f1f3703e66b574040ab64c6041d159717))

### Other

- chore: 0.114.1 — the version this landing carries ([`698743f`](https://github.com/JLRoper/agent-worktree-gui/commit/698743f96fa9cd83a0a533c7e828f8d6e8759e0d))

## v0.114.0 — 2026-11-03 · 2 commits

[`cad0469`](https://github.com/JLRoper/agent-worktree-gui/commit/cad046900e7cee47060a7c467e72196ed3fb8331) · [compare v0.113.0...v0.114.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.113.0...v0.114.0)

### Docs & tests

- docs: render the 0.111.2 and 0.111.3 sections, both missing at once ([`b64d8f0`](https://github.com/JLRoper/agent-worktree-gui/commit/b64d8f0b2f186fdd2a007d24ca1d37c4241daafe))
- test: both routes into the pipeline flow, judged visible and clean at 1280 and 1821 ([`cad0469`](https://github.com/JLRoper/agent-worktree-gui/commit/cad046900e7cee47060a7c467e72196ed3fb8331))

## v0.113.0 — 2026-11-03 · 3 commits

[`743789d`](https://github.com/JLRoper/agent-worktree-gui/commit/743789d4c3bff71d5f65c33a4b125a0d41d659a6) · [compare v0.111.3...v0.113.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.111.3...v0.113.0)

### Added

- feat: the Gateway tab starts and stops the Matrix bridge ([`d75488f`](https://github.com/JLRoper/agent-worktree-gui/commit/d75488fcd99f3bb8a741f46de207f703c963fd58))
- feat: the bridge starts with the panel, and its four settings are editable ([`86c659d`](https://github.com/JLRoper/agent-worktree-gui/commit/86c659d927c0eba82cbea30f110d9894a5d8a78d))

### Other

- chore: 0.113.0 — the version this landing carries ([`743789d`](https://github.com/JLRoper/agent-worktree-gui/commit/743789d4c3bff71d5f65c33a4b125a0d41d659a6))

## v0.111.3 — 2026-11-03 · 2 commits

[`4ebaa62`](https://github.com/JLRoper/agent-worktree-gui/commit/4ebaa6261b80a5a0fd563c9355e07027771271d4) · [compare v0.111.2...v0.111.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.111.2...v0.111.3)

### Docs & tests

- docs: the critique counts its own findings, and its two findings that need geometry ([`1036d5d`](https://github.com/JLRoper/agent-worktree-gui/commit/1036d5d641f83640c188333f6fab1f4f59bafcc6))

### Other

- chore: 0.111.3 — the version this landing carries ([`4ebaa62`](https://github.com/JLRoper/agent-worktree-gui/commit/4ebaa6261b80a5a0fd563c9355e07027771271d4))

## v0.111.2 — 2026-11-03 · 3 commits

[`a980b30`](https://github.com/JLRoper/agent-worktree-gui/commit/a980b30988c29e0006a0bfec8b80237e355ed925) · [compare v0.111.1...v0.111.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.111.1...v0.111.2)

### Docs & tests

- docs: render the 0.111.1 section, after main carried d3b3954 ([`19879ba`](https://github.com/JLRoper/agent-worktree-gui/commit/19879ba5a920540636f6b1e01f6b08e5ab48f0cc))
- docs: critique the pipeline flow's architecture — the diagnosis holds, the price does not ([`34c2f54`](https://github.com/JLRoper/agent-worktree-gui/commit/34c2f5475f8c2e60a68b1db66baa6cbdeaaf6ec4))

### Other

- chore: 0.111.2 — the version this landing carries ([`a980b30`](https://github.com/JLRoper/agent-worktree-gui/commit/a980b30988c29e0006a0bfec8b80237e355ed925))

## v0.111.1 — 2026-11-03 · 3 commits

[`d3b3954`](https://github.com/JLRoper/agent-worktree-gui/commit/d3b3954afb1e19c5a71be88ea8832723ee7c2567) · [compare v0.111.0...v0.111.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.111.0...v0.111.1)

### Docs & tests

- docs: render the 0.111.0 section, after main moved to 75e648c ([`2bc4dcf`](https://github.com/JLRoper/agent-worktree-gui/commit/2bc4dcf240e02220686e352a975035af8ab3e12b))
- docs: review the pipeline flow's technology — the drawing that carries state ([`8371146`](https://github.com/JLRoper/agent-worktree-gui/commit/83711460884b68b4c49ed12a3d99fdfbb9492f82))

### Other

- chore: 0.111.1 — the version this landing carries ([`d3b3954`](https://github.com/JLRoper/agent-worktree-gui/commit/d3b3954afb1e19c5a71be88ea8832723ee7c2567))

## v0.111.0 — 2026-11-03 · 4 commits

[`75e648c`](https://github.com/JLRoper/agent-worktree-gui/commit/75e648c3708b9fa5f1d222226b4396e5593f8b1b) · [compare v0.110.0...v0.111.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.110.0...v0.111.0)

### Added

- feat: a task on a pipeline is driven stage by stage, to the pipeline's own limits ([`a71453c`](https://github.com/JLRoper/agent-worktree-gui/commit/a71453c104355b20bbb2277a9d044d0a948c90e8))

### Docs & tests

- docs: render the 0.110.0 section, after main moved to b662bce ([`43d4b94`](https://github.com/JLRoper/agent-worktree-gui/commit/43d4b948502021f3c3b514c91443995c244b1617))
- docs: a render is never folded into the bump it describes ([`db52ecd`](https://github.com/JLRoper/agent-worktree-gui/commit/db52ecd4511f8ea88acac42958e7c540af03f5bf))

### Other

- chore: 0.111.0 — the version this landing carries ([`75e648c`](https://github.com/JLRoper/agent-worktree-gui/commit/75e648c3708b9fa5f1d222226b4396e5593f8b1b))

## v0.110.0 — 2026-11-03 · 5 commits

[`b662bce`](https://github.com/JLRoper/agent-worktree-gui/commit/b662bce1b2f09815853d0434471539ec629dc71f) · [compare v0.109.0...v0.110.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.109.0...v0.110.0)

### Added

- feat: the DELIVERABLES list gets its backend — a store, a harvest, and two real routes ([`203093e`](https://github.com/JLRoper/agent-worktree-gui/commit/203093e5b7cbf47107df1dcda193bde88f5bab1a))

### Docs & tests

- docs: render the changelog after the merge, so its links name main's commits ([`65b7c01`](https://github.com/JLRoper/agent-worktree-gui/commit/65b7c016e1611e54690130a892ccec86087cc86e))
- docs: the changelog is rendered after the merge, never on the branch ([`1ba00e9`](https://github.com/JLRoper/agent-worktree-gui/commit/1ba00e9f9bd5d44bf631763f1202b2eeada20fbc))
- docs: render the 0.109.0 section, after main moved to 9166869 ([`b26631b`](https://github.com/JLRoper/agent-worktree-gui/commit/b26631b4ee31304be3e71373eb8995aa4ae740fb))

### Other

- chore: 0.110.0 — the version this landing carries ([`b662bce`](https://github.com/JLRoper/agent-worktree-gui/commit/b662bce1b2f09815853d0434471539ec629dc71f))

## v0.109.0 — 2026-11-03 · 3 commits

[`9166869`](https://github.com/JLRoper/agent-worktree-gui/commit/9166869b5fde0c0883a54a099ff2c6ed57eb2d46) · [compare v0.106.2...v0.109.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.106.2...v0.109.0)

### Added

- feat: the queue row leads with what it is, its state and what it waits on ([`48f484e`](https://github.com/JLRoper/agent-worktree-gui/commit/48f484e443cb21ece9c93fbcd076fc026357f7ad))

### Docs & tests

- docs: render the changelog through 0.106.2, where it had stopped at 0.91.0 ([`7f55744`](https://github.com/JLRoper/agent-worktree-gui/commit/7f55744092c0774c9b7391438d6c3ee051fca167))

### Other

- chore: 0.109.0 — the version this landing carries ([`9166869`](https://github.com/JLRoper/agent-worktree-gui/commit/9166869b5fde0c0883a54a099ff2c6ed57eb2d46))

## v0.106.2 — 2026-11-03 · 2 commits

[`1641e5a`](https://github.com/JLRoper/agent-worktree-gui/commit/1641e5a71bb9ac83369a5e6d0aadf6fc999a7e7e) · [compare v0.106.1...v0.106.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.106.1...v0.106.2)

### Docs & tests

- docs: the Settings strip names every tab it draws, and the count comes from that list ([`728478f`](https://github.com/JLRoper/agent-worktree-gui/commit/728478f40efbf8d5827b0acd69b4528606c4b65f))

### Other

- chore: 0.106.2 — the version this landing carries ([`1641e5a`](https://github.com/JLRoper/agent-worktree-gui/commit/1641e5a71bb9ac83369a5e6d0aadf6fc999a7e7e))

## v0.106.1 — 2026-11-03 · 3 commits

[`47e2774`](https://github.com/JLRoper/agent-worktree-gui/commit/47e277478268237eb519ef54e0d396e08808dc65) · [compare v0.106.0...v0.106.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.106.0...v0.106.1)

### Added

- feat: the pipeline flow is a drawing, and one modal opens it from Settings and a queue row ([`28433cc`](https://github.com/JLRoper/agent-worktree-gui/commit/28433ccec2dfd77520d094d8249bbae1078032bd))

### Docs & tests

- test: the modal's source checks read a normalised copy, so a CRLF checkout cannot fail them ([`fa83696`](https://github.com/JLRoper/agent-worktree-gui/commit/fa8369627c0e17cd7076f7732571e618aeb33e77))

### Other

- chore: 0.106.1 — the version this landing carries ([`47e2774`](https://github.com/JLRoper/agent-worktree-gui/commit/47e277478268237eb519ef54e0d396e08808dc65))

## v0.106.0 — 2026-11-03 · 2 commits

[`4c42a05`](https://github.com/JLRoper/agent-worktree-gui/commit/4c42a05c297647f686adb7ee7291a322f02b8bd8) · [compare v0.105.0...v0.106.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.105.0...v0.106.0)

### Added

- feat: every brief teaches the DELIVER marker, and the list says what a deliverable is ([`9b4c462`](https://github.com/JLRoper/agent-worktree-gui/commit/9b4c4623394ce417ddfc3f404c8f2aaeea02f112))

### Other

- chore: 0.106.0 — the version this landing carries ([`4c42a05`](https://github.com/JLRoper/agent-worktree-gui/commit/4c42a05c297647f686adb7ee7291a322f02b8bd8))

## v0.105.0 — 2026-11-03 · 2 commits

[`0ef104a`](https://github.com/JLRoper/agent-worktree-gui/commit/0ef104a5497607e602903a83507c5b9e1cbb2140) · [compare v0.104.0...v0.105.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.104.0...v0.105.0)

### Fixed

- fix: a restart waits only for a thread it named, and only a new version is a bounce for nothing ([`ed915e9`](https://github.com/JLRoper/agent-worktree-gui/commit/ed915e923becbaf9fc01d43d76918e026a29efa8))

### Other

- chore: 0.105.0 — the version this landing carries ([`0ef104a`](https://github.com/JLRoper/agent-worktree-gui/commit/0ef104a5497607e602903a83507c5b9e1cbb2140))

## v0.104.0 — 2026-11-03 · 2 commits

[`c55f88f`](https://github.com/JLRoper/agent-worktree-gui/commit/c55f88f54672082b078d3ba7319a65cb91919505) · [compare v0.103.0...v0.104.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.103.0...v0.104.0)

### Added

- feat: the DELIVERABLES hand-back button and its list ([`ed97151`](https://github.com/JLRoper/agent-worktree-gui/commit/ed971511bb6010ef239a45544c6f430c854f4d7e))

### Other

- chore: 0.104.0 — the version this landing carries ([`c55f88f`](https://github.com/JLRoper/agent-worktree-gui/commit/c55f88f54672082b078d3ba7319a65cb91919505))

## v0.103.0 — 2026-11-03 · 2 commits

[`206d61e`](https://github.com/JLRoper/agent-worktree-gui/commit/206d61eaa78b15893285793456ac27b82dff52eb) · [compare v0.102.0...v0.103.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.102.0...v0.103.0)

### Docs & tests

- docs: re-measure Appendix A at the 0.102.0 tip, after #317 moved app.js ([`2f53651`](https://github.com/JLRoper/agent-worktree-gui/commit/2f53651de97c16f8b1aec277e169aceddb5609e6))

### Other

- chore: 0.103.0 — the version this landing carries ([`206d61e`](https://github.com/JLRoper/agent-worktree-gui/commit/206d61eaa78b15893285793456ac27b82dff52eb))

## v0.102.0 — 2026-11-03 · 3 commits

[`6a25c5b`](https://github.com/JLRoper/agent-worktree-gui/commit/6a25c5b73b7991a76dd9272b424e684584cbdd5f) · [compare v0.101.0...v0.102.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.101.0...v0.102.0)

### Docs & tests

- docs: re-measure Appendix A at the 0.101.0 tip, where server.js moved ([`a7be2cc`](https://github.com/JLRoper/agent-worktree-gui/commit/a7be2cc470add79b189899521f1431dd0e37db5b))

### Other

- Settings > Bundles: list an imported bundle's pipelines and refuse it by code ([`4c68b17`](https://github.com/JLRoper/agent-worktree-gui/commit/4c68b17986779f28b2047c6f9c122b471a7ecb59))
- chore: 0.102.0 — the version this landing carries ([`6a25c5b`](https://github.com/JLRoper/agent-worktree-gui/commit/6a25c5b73b7991a76dd9272b424e684584cbdd5f))

## v0.101.0 — 2026-11-03 · 2 commits

[`4463e0e`](https://github.com/JLRoper/agent-worktree-gui/commit/4463e0e0fc7332f8c263da99c572fcdf211ed720) · [compare v0.100.0...v0.101.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.100.0...v0.101.0)

### Added

- feat: a review wait is a timer on the tree, not a worker sleeping in a run ([`27b8f64`](https://github.com/JLRoper/agent-worktree-gui/commit/27b8f646f7f13b907e9192ff6bcefcf58cb89093))

### Other

- chore: 0.101.0 — the version this landing carries ([`4463e0e`](https://github.com/JLRoper/agent-worktree-gui/commit/4463e0e0fc7332f8c263da99c572fcdf211ed720))

## v0.100.0 — 2026-11-03 · 2 commits

[`e7beb8e`](https://github.com/JLRoper/agent-worktree-gui/commit/e7beb8e19118dca8bb6c8a3052923d98778b0c7c) · [compare v0.99.0...v0.100.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.99.0...v0.100.0)

### Docs & tests

- docs: re-measure architecture.md at the 0.99.0 tip, where the test counts moved ([`9357baa`](https://github.com/JLRoper/agent-worktree-gui/commit/9357baa648b7795ab3f0f3db2dd6bfff9c71ee6f))

### Other

- chore: 0.100.0 — the version this landing carries ([`e7beb8e`](https://github.com/JLRoper/agent-worktree-gui/commit/e7beb8e19118dca8bb6c8a3052923d98778b0c7c))

## v0.99.0 — 2026-11-03 · 1 commit

[`e4cb244`](https://github.com/JLRoper/agent-worktree-gui/commit/e4cb244e032333aeaf7e0cd8ac65b03759ed6b57) · [compare v0.98.0...v0.99.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.98.0...v0.99.0)

### Other

- Stop the version gate passing a branch that is merely behind main (#312) ([`e4cb244`](https://github.com/JLRoper/agent-worktree-gui/commit/e4cb244e032333aeaf7e0cd8ac65b03759ed6b57))

## v0.98.0 — 2026-11-03 · 5 commits

[`fe629de`](https://github.com/JLRoper/agent-worktree-gui/commit/fe629de57a2e76e5d917d1176961fdc42e57c113) · [compare v0.95.0...v0.98.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.95.0...v0.98.0)

### Docs & tests

- docs: plan the DELIVER handback — marker, harvest seam, store and header list ([`70d7dea`](https://github.com/JLRoper/agent-worktree-gui/commit/70d7dea0bcd6f11964397c90732782b0c5079ddc))
- docs: review the DELIVER handback plan — 3 blockers, 14 must-fixes, 15 nits ([`a656a55`](https://github.com/JLRoper/agent-worktree-gui/commit/a656a55fb6a06e092a33a4e1555b0de514f9f78a))
- docs: revise the deliverables plan against the review — B1-B3 and M1-M14 ([`2c2ac91`](https://github.com/JLRoper/agent-worktree-gui/commit/2c2ac91be7d53479f9b4e2bee39ef6ef771d4dc4))
- docs: settle the two choices — image glyph, paragraph on every tree turn ([`bdcc61b`](https://github.com/JLRoper/agent-worktree-gui/commit/bdcc61bece263d4ad9cc9fbee4b5fa1f81040174))

### Other

- chore: 0.98.0 — the version this landing carries ([`fe629de`](https://github.com/JLRoper/agent-worktree-gui/commit/fe629de57a2e76e5d917d1176961fdc42e57c113))

## v0.95.0 — 2026-11-03 · 2 commits

[`9669681`](https://github.com/JLRoper/agent-worktree-gui/commit/9669681c62feb6e24c312459ca69c60cd931c0db) · [compare v0.94.0...v0.95.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.94.0...v0.95.0)

### Docs & tests

- test: both app.js pins cut their own section, not a neighbour's closer ([`f4ee22b`](https://github.com/JLRoper/agent-worktree-gui/commit/f4ee22bba7d4f1e8b274830d60c01b0d182109f0))

### Other

- chore: 0.95.0 — the version this landing carries ([`9669681`](https://github.com/JLRoper/agent-worktree-gui/commit/9669681c62feb6e24c312459ca69c60cd931c0db))

## v0.94.0 — 2026-11-03 · 2 commits

[`e88dc53`](https://github.com/JLRoper/agent-worktree-gui/commit/e88dc53d5ecc746da8ace48bb2e0cbfaca6594e8) · [compare v0.93.1...v0.94.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.93.1...v0.94.0)

### Added

- feat: the version bump tags itself, and a backfill repairs the ones it missed ([`297b957`](https://github.com/JLRoper/agent-worktree-gui/commit/297b957d9d192ff301995e4dbd2a48f14b600584))

### Other

- chore: 0.94.0 — the version this landing carries ([`e88dc53`](https://github.com/JLRoper/agent-worktree-gui/commit/e88dc53d5ecc746da8ace48bb2e0cbfaca6594e8))

## v0.93.1 — 2026-11-03 · 1 commit

[`6db8f29`](https://github.com/JLRoper/agent-worktree-gui/commit/6db8f29c44553ad6a8b9e8cb3a1428d4261c1d91) · [compare v0.93.0...v0.93.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.93.0...v0.93.1)

### Fixed

- fix: a branch that never committed is not MERGED ([`6db8f29`](https://github.com/JLRoper/agent-worktree-gui/commit/6db8f29c44553ad6a8b9e8cb3a1428d4261c1d91))

## v0.93.0 — 2026-11-03 · 2 commits

[`dc5bde2`](https://github.com/JLRoper/agent-worktree-gui/commit/dc5bde23d6d5af4e77775780f5a29e4b27a7a57b) · [compare v0.92.0...v0.93.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.92.0...v0.93.0)

### Added

- feat: a queue sweep on every settle, and a failsafe for the quiet board ([`dc5bde2`](https://github.com/JLRoper/agent-worktree-gui/commit/dc5bde23d6d5af4e77775780f5a29e4b27a7a57b))

### Docs & tests

- test: the aggressive acceptance checks the switch where it now lives ([`f9f103d`](https://github.com/JLRoper/agent-worktree-gui/commit/f9f103d5735eb2ef86185ebb9c3d843cccce31e7))

## v0.92.0 — 2026-11-03 · 1 commit

[`f55fecb`](https://github.com/JLRoper/agent-worktree-gui/commit/f55fecb257a688918bec20bab34efc3dcfef441b) · [compare v0.91.0...v0.92.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.91.0...v0.92.0)

### Added

- feat: the aggressive switch moves into an assistant's Settings pane ([`f55fecb`](https://github.com/JLRoper/agent-worktree-gui/commit/f55fecb257a688918bec20bab34efc3dcfef441b))

## v0.91.0 — 2026-11-03 · 1 commit

[`99e58cf`](https://github.com/JLRoper/agent-worktree-gui/commit/99e58cf34ace8b8c7f738c44925b26a04ee3fd19) · [compare v0.90.2...v0.91.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.90.2...v0.91.0)

### Added

- feat: the chart draws the top N worktrees, and its arrow says how many are behind it ([`99e58cf`](https://github.com/JLRoper/agent-worktree-gui/commit/99e58cf34ace8b8c7f738c44925b26a04ee3fd19))

## v0.90.2 — 2026-11-03 · 1 commit

[`c7b6912`](https://github.com/JLRoper/agent-worktree-gui/commit/c7b6912c0b3158c5ce0d55427470d2aa0d38f53c) · [compare v0.90.1...v0.90.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.90.1...v0.90.2)

### Fixed

- fix: config.json is written atomically, so a reader never sees it torn (#304) ([`c7b6912`](https://github.com/JLRoper/agent-worktree-gui/commit/c7b6912c0b3158c5ce0d55427470d2aa0d38f53c))

## v0.90.1 — 2026-11-03 · 2 commits

[`9474bf1`](https://github.com/JLRoper/agent-worktree-gui/commit/9474bf15c3aa45cd1b7e3a916905a5d08a3bc30a) · [compare v0.90.0...v0.90.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.90.0...v0.90.1)

### Fixed

- fix: size an approval card from approvals.timeout, not a copied 600 s ([`4e36aa6`](https://github.com/JLRoper/agent-worktree-gui/commit/4e36aa66efe7973ba5425ef54515f656283b4716))

### Other

- chore: 0.90.1 — the review finding over 0.90.0 ([`9474bf1`](https://github.com/JLRoper/agent-worktree-gui/commit/9474bf15c3aa45cd1b7e3a916905a5d08a3bc30a))

## v0.90.0 — 2026-11-03 · 2 commits

[`b8106ed`](https://github.com/JLRoper/agent-worktree-gui/commit/b8106ed5a284707c2a5030b30efd2505d7004e6b) · [compare v0.87.2...v0.90.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.87.2...v0.90.0)

### Fixed

- fix: an approval card keeps the whole window the gateway waits, 600 s by default ([`add38f3`](https://github.com/JLRoper/agent-worktree-gui/commit/add38f3137a1ae3316b187761d280938baae3472))

### Other

- chore: 0.90.0 — the version this landing carries over 0.87.0 ([`b8106ed`](https://github.com/JLRoper/agent-worktree-gui/commit/b8106ed5a284707c2a5030b30efd2505d7004e6b))

## v0.87.2 — 2026-11-03 · 2 commits

[`2e444e0`](https://github.com/JLRoper/agent-worktree-gui/commit/2e444e0ca4abeb17cabeac2e298d486a09947c46) · [compare v0.87.1...v0.87.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.87.1...v0.87.2)

### Docs & tests

- docs: adjudicate the two architectural reviews into one costed seam list ([`3592b1e`](https://github.com/JLRoper/agent-worktree-gui/commit/3592b1e7a623891906817ee790dfe1aec8d842de))
- docs: fold the four reviews into one offline page, and land both missing inputs ([`2e444e0`](https://github.com/JLRoper/agent-worktree-gui/commit/2e444e0ca4abeb17cabeac2e298d486a09947c46))

## v0.87.1 — 2026-11-03 · 1 commit

[`e6e11fb`](https://github.com/JLRoper/agent-worktree-gui/commit/e6e11fbaa5bb1f3ebff204a61e507cfe5616ccaf) · [compare v0.87.0...v0.87.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.87.0...v0.87.1)

### Docs & tests

- docs: measure the top-down architectural review and name every seam of the split ([`e6e11fb`](https://github.com/JLRoper/agent-worktree-gui/commit/e6e11fbaa5bb1f3ebff204a61e507cfe5616ccaf))

## v0.87.0 — 2026-11-03 · 1 commit

[`4f660d2`](https://github.com/JLRoper/agent-worktree-gui/commit/4f660d2ca84278fc4e1bf648d4218a4ab055ea5c) · [compare v0.86.0...v0.87.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.86.0...v0.87.0)

### Added

- feat: every queue card names its project beside the files ([`4f660d2`](https://github.com/JLRoper/agent-worktree-gui/commit/4f660d2ca84278fc4e1bf648d4218a4ab055ea5c))

## v0.86.0 — 2026-11-03 · 2 commits

[`489389d`](https://github.com/JLRoper/agent-worktree-gui/commit/489389d9094e350030acce89d13cce2fe61bf3a9) · [compare v0.85.2...v0.86.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.85.2...v0.86.0)

### Added

- feat: the HUMAN rotation includes an assistant's own question, and opens its float ([`489389d`](https://github.com/JLRoper/agent-worktree-gui/commit/489389d9094e350030acce89d13cce2fe61bf3a9))

### Docs & tests

- docs: 0.85.2 — Assistant-2's task-queue assessment, copied verbatim ([`42ccec4`](https://github.com/JLRoper/agent-worktree-gui/commit/42ccec4c210a7694e7c6f99674d42df2815a40b9))

## v0.85.2 — 2026-11-03 · 4 commits

[`97b17e1`](https://github.com/JLRoper/agent-worktree-gui/commit/97b17e13907664779c35ecbf453e7916593df309) · [compare v0.85.1...v0.85.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.85.1...v0.85.2)

### Added

- feat: tag every version bump, and render CHANGELOG.md between the tags ([`956cb71`](https://github.com/JLRoper/agent-worktree-gui/commit/956cb71e2b70573786ab01300fff35787bdd8049))
- feat: a gate that fails when a version bump has no tag ([`129f81d`](https://github.com/JLRoper/agent-worktree-gui/commit/129f81d981e70736b7b0087431ee935a5cb48ff0))

### Docs & tests

- docs: re-render the changelog on 0.85.0, and anchor the bump main picked up ([`bf41b2f`](https://github.com/JLRoper/agent-worktree-gui/commit/bf41b2f67c000ccb4a8437ee1ce13c627963ed07))
- test: the two rotted harnesses are live gates again, and wired into the runner (#299) ([`97b17e1`](https://github.com/JLRoper/agent-worktree-gui/commit/97b17e13907664779c35ecbf453e7916593df309))

## v0.85.1 — 2026-11-03 · 2 commits

[`163fed3`](https://github.com/JLRoper/agent-worktree-gui/commit/163fed33db6966505c086bc1f134aae56e4a78be) · [compare v0.85.0...v0.85.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.85.0...v0.85.1)

### Added

- feat: Settings → Gateway saves OpenRouter profiles and restarts either process on its own press ([`03b3ff0`](https://github.com/JLRoper/agent-worktree-gui/commit/03b3ff0b07674fe9c401c94a7e2250aa0006238d))

### Fixed

- fix: the stale-worktree threshold commits on Enter, and the tail chip is written once (#295) ([`163fed3`](https://github.com/JLRoper/agent-worktree-gui/commit/163fed33db6966505c086bc1f134aae56e4a78be))

## v0.85.0 — 2026-11-03 · 1 commit

[`44cb6a8`](https://github.com/JLRoper/agent-worktree-gui/commit/44cb6a8d31dd6a5b0eadaa2143b537022e06cdb5) · [compare v0.84.0...v0.85.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.84.0...v0.85.0)

### Docs & tests

- test: the minimized composer block, driven in a real browser at two window heights ([`44cb6a8`](https://github.com/JLRoper/agent-worktree-gui/commit/44cb6a8d31dd6a5b0eadaa2143b537022e06cdb5))

## v0.84.0 — 2026-11-03 · 1 commit

[`cc61bb9`](https://github.com/JLRoper/agent-worktree-gui/commit/cc61bb9e76b961222adcb8243df3828e967f9342) · [compare v0.83.0...v0.84.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.83.0...v0.84.0)

### Added

- feat: a card with every turn folded puts the composer block under its head ([`cc61bb9`](https://github.com/JLRoper/agent-worktree-gui/commit/cc61bb9e76b961222adcb8243df3828e967f9342))

## v0.83.0 — 2026-11-03 · 2 commits

[`a99883f`](https://github.com/JLRoper/agent-worktree-gui/commit/a99883f7a0825fabd81a4bb5e75a48242d3282ce) · [compare v0.82.0...v0.83.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.82.0...v0.83.0)

### Added

- feat: a HUMAN button beside NOT-RUNNING cycles every open permission and clarify question ([`a99883f`](https://github.com/JLRoper/agent-worktree-gui/commit/a99883f7a0825fabd81a4bb5e75a48242d3282ce))

### Fixed

- fix: the pipeline window's move press reads the stage SELECT, not the first stage row ([`92e8735`](https://github.com/JLRoper/agent-worktree-gui/commit/92e8735a8a73fc32afe3ebda353c26aa3348a5eb))

## v0.82.0 — 2026-11-03 · 1 commit

[`298fa1e`](https://github.com/JLRoper/agent-worktree-gui/commit/298fa1e46a2ddb8177a18460bb57c7a8086e4277) · [compare v0.81.0...v0.82.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.81.0...v0.82.0)

### Docs & tests

- test: the task pipeline window, end to end in a real browser — 47 cases, and the move press is dead ([`298fa1e`](https://github.com/JLRoper/agent-worktree-gui/commit/298fa1e46a2ddb8177a18460bb57c7a8086e4277))

## v0.81.0 — 2026-11-03 · 3 commits

[`4102020`](https://github.com/JLRoper/agent-worktree-gui/commit/4102020c8c837f14c4767e5326145202035e1f73) · [compare v0.80.0...v0.81.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.80.0...v0.81.0)

### Added

- feat: a task can be put on a pipeline — the control, the write, and the studio's own seed ([`6da7bad`](https://github.com/JLRoper/agent-worktree-gui/commit/6da7badb88175fa69b6ca39d22ae841b1d4788dc))
- feat: the Pipeline tab edits the catalogue, and /api/pipelines reads and saves it ([`4102020`](https://github.com/JLRoper/agent-worktree-gui/commit/4102020c8c837f14c4767e5326145202035e1f73))

### Fixed

- fix: an uncomputable time in stage is shown as unknown, not counted up from the open ([`00a6703`](https://github.com/JLRoper/agent-worktree-gui/commit/00a67035ef2a27bb27eae86cbd49396db7e0e591))

## v0.80.0 — 2026-11-03 · 5 commits

[`c5aa9f7`](https://github.com/JLRoper/agent-worktree-gui/commit/c5aa9f7effd637956aaea6eddfe6489e3fb62889) · [compare v0.79.1...v0.80.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.79.1...v0.80.0)

### Added

- feat: the panel can read a studio pipeline bundle, and say where a task sits in it ([`531115b`](https://github.com/JLRoper/agent-worktree-gui/commit/531115b5e19eb835fc9625a46d6162d8f64e81a9))
- feat: a task's pipeline reads as one window model — every stage, its gate, and time in stage ([`affbd9a`](https://github.com/JLRoper/agent-worktree-gui/commit/affbd9a0b42efe47f740b046fdf5aab4e350cf7d))
- feat: a Queue row opens its pipeline window — stages in order, the current one marked, an unresolved record named ([`56492a1`](https://github.com/JLRoper/agent-worktree-gui/commit/56492a145bb63e32ab1c19e28b353f61f3c95705))

### Docs & tests

- test: a browser gate for the task pipeline window — 46 checks over four records, and 0/8 on the base ([`e4122ec`](https://github.com/JLRoper/agent-worktree-gui/commit/e4122ecd66b116990a687a5837523e0ff41ec968))

### Other

- chore: 0.80.0 — the task pipeline window, and the script that proves it ([`c5aa9f7`](https://github.com/JLRoper/agent-worktree-gui/commit/c5aa9f7effd637956aaea6eddfe6489e3fb62889))

## v0.79.1 — 2026-11-03 · 2 commits

[`3a1d164`](https://github.com/JLRoper/agent-worktree-gui/commit/3a1d1649ca7f97ea41d57d429602c3c670c8d11a) · [compare v0.79.0...v0.79.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.79.0...v0.79.1)

### Fixed

- fix: keep the assistant chat's last message above the composer ([`3a1d164`](https://github.com/JLRoper/agent-worktree-gui/commit/3a1d1649ca7f97ea41d57d429602c3c670c8d11a))

### Docs & tests

- test: measure 0.78.1 against 0.75.0 on one identical 200-row board ([`9a6e4c8`](https://github.com/JLRoper/agent-worktree-gui/commit/9a6e4c8ae9b4ef736e937b582eaa5cac3b7549ae))

## v0.79.0 — 2026-11-03 · 1 commit

[`2700cc4`](https://github.com/JLRoper/agent-worktree-gui/commit/2700cc4de418ef35ffc93476a1dbcc7f1d4330ae) · [compare v0.78.2...v0.79.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.78.2...v0.79.0)

### Docs & tests

- test: profile the four reader-facing paths on a seeded 201-row store ([`2700cc4`](https://github.com/JLRoper/agent-worktree-gui/commit/2700cc4de418ef35ffc93476a1dbcc7f1d4330ae))

## v0.78.2 — 2026-11-03 · 1 commit

[`7836d71`](https://github.com/JLRoper/agent-worktree-gui/commit/7836d7107d5be70102d14522eb71b0fb423bfb37) · [compare v0.78.1...v0.78.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.78.1...v0.78.2)

### Docs & tests

- docs: efficiency review of the 0.75.0..0.78.1 delta ([`7836d71`](https://github.com/JLRoper/agent-worktree-gui/commit/7836d7107d5be70102d14522eb71b0fb423bfb37))

## v0.78.1 — 2026-11-03 · 3 commits

[`fd36130`](https://github.com/JLRoper/agent-worktree-gui/commit/fd36130900d116dd1833984f11f6077ea64643b9) · [compare v0.78.0...v0.78.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.78.0...v0.78.1)

### Fixed

- fix: a configured remote the checkout lacks falls back to origin, so every row stops reading NO BASE REF ([`fd36130`](https://github.com/JLRoper/agent-worktree-gui/commit/fd36130900d116dd1833984f11f6077ea64643b9))

### Docs & tests

- docs: playwright round 1 — every verdict in agent-worktree-gui reads NO BASE REF ([`74395a2`](https://github.com/JLRoper/agent-worktree-gui/commit/74395a2f534072b3850d2afbcaaa8ae046626af3))
- docs: name the contrast instance in round 1's report ([`9c00028`](https://github.com/JLRoper/agent-worktree-gui/commit/9c00028f0284a95e39bbe2f8848c81f15c51929d))

## v0.78.0 — 2026-11-03 · 1 commit

[`e544b43`](https://github.com/JLRoper/agent-worktree-gui/commit/e544b436c37955fa955c378ce342417e4d6a76f7) · [compare v0.77.2...v0.78.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.77.2...v0.78.0)

### Added

- feat: the console draws the agent's markdown, with a raw view and a focus control ([`e544b43`](https://github.com/JLRoper/agent-worktree-gui/commit/e544b436c37955fa955c378ce342417e4d6a76f7))

## v0.77.2 — 2026-11-03 · 4 commits

[`4ba624e`](https://github.com/JLRoper/agent-worktree-gui/commit/4ba624e47192545b375e872db90f4a719bd640a4) · [compare v0.77.1...v0.77.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.77.1...v0.77.2)

### Fixed

- fix: a held drag scrolls the queue's pane, so a card lands where the pointer is ([`a25f134`](https://github.com/JLRoper/agent-worktree-gui/commit/a25f134ed7ed03773f4f8535df7fac315ed9516d))
- fix: a refused drop keeps its reason in view while the queue is scrolled ([`f285fb9`](https://github.com/JLRoper/agent-worktree-gui/commit/f285fb90088669ba7d91c3cdc687ccd0999948b9))

### Docs & tests

- test: a person-level drag gate proves the lift, the edge drop and the refusal, red on 0.77.1 ([`3f5a104`](https://github.com/JLRoper/agent-worktree-gui/commit/3f5a10404e5099638700124aee3502f958679834))

### Other

- chore: 0.77.2 — the patch over main's 0.77.1 ([`4ba624e`](https://github.com/JLRoper/agent-worktree-gui/commit/4ba624e47192545b375e872db90f4a719bd640a4))

## v0.77.1 — 2026-11-03 · 2 commits

[`c652f51`](https://github.com/JLRoper/agent-worktree-gui/commit/c652f51efed9ea2ba52ce15459e8e304aaf5eb0d) · [compare v0.77.0...v0.77.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.77.0...v0.77.1)

### Fixed

- fix: a restart entry fires once, and a replay is refused by name ([`c652f51`](https://github.com/JLRoper/agent-worktree-gui/commit/c652f51efed9ea2ba52ce15459e8e304aaf5eb0d))

### Docs & tests

- docs: a read-only visual audit of the assistant queue pane ([`9581cef`](https://github.com/JLRoper/agent-worktree-gui/commit/9581cef862fa482cd965558c47eeea01cb592890))

## v0.77.0 — 2026-11-03 · 3 commits

[`ab2db8c`](https://github.com/JLRoper/agent-worktree-gui/commit/ab2db8c4a1024f364854ed9b58ecb5f552e1f3b2) · [compare v0.76.0...v0.77.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.76.0...v0.77.0)

### Fixed

- fix: the parked turn's card stops offering a steer the gateway refuses ([`73fd0fb`](https://github.com/JLRoper/agent-worktree-gui/commit/73fd0fb5b6dcc4041d23d5480f97e4fd946b8947))

### Docs & tests

- test: a gate proves the three steer refusals, red on 0.74.0 ([`c74a1af`](https://github.com/JLRoper/agent-worktree-gui/commit/c74a1af0cbea54260453899bf20b2b6c1852bca3))

### Other

- chore: 0.77.0 — the patch over main's 0.76.0 ([`ab2db8c`](https://github.com/JLRoper/agent-worktree-gui/commit/ab2db8c4a1024f364854ed9b58ecb5f552e1f3b2))

## v0.76.0 — 2026-11-03 · 5 commits

[`eeec9fe`](https://github.com/JLRoper/agent-worktree-gui/commit/eeec9febce07223d40bd6aca2557d42adadfa9ee) · [compare v0.75.0...v0.76.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.75.0...v0.76.0)

### Fixed

- fix: a hold-less park whose reason names a done row says the reason is stale ([`6e7f7b6`](https://github.com/JLRoper/agent-worktree-gui/commit/6e7f7b695b897cdadbe370ed7c0289d270119bf7))
- fix: a sentry pass that throws cannot skip the queue sweep ([`1ea2821`](https://github.com/JLRoper/agent-worktree-gui/commit/1ea282129c40396e1201e0041f77c869f035f198))

### Docs & tests

- test: a gate proves the question chip on a parked row, red on 0.73.3 ([`35b3c82`](https://github.com/JLRoper/agent-worktree-gui/commit/35b3c825488618737f77ef97d9dd36ab9248b307))
- test: a gate proves a stale park reason and a sweep a failed pass cannot skip, red on 0.75.0 ([`c66aaa8`](https://github.com/JLRoper/agent-worktree-gui/commit/c66aaa8aea89456df852df111b618d8b61f6e091))

### Other

- chore: 0.76.0 — the patch over main's 0.75.0 ([`eeec9fe`](https://github.com/JLRoper/agent-worktree-gui/commit/eeec9febce07223d40bd6aca2557d42adadfa9ee))

## v0.75.0 — 2026-11-02 · 1 commit

[`dd11c9f`](https://github.com/JLRoper/agent-worktree-gui/commit/dd11c9f9aa2dc7d52043b15bf05ae8e16ac082d5) · [compare v0.74.0...v0.75.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.74.0...v0.75.0)

### Added

- feat: a row parked on a question wears a question chip ([`dd11c9f`](https://github.com/JLRoper/agent-worktree-gui/commit/dd11c9f9aa2dc7d52043b15bf05ae8e16ac082d5))

## v0.74.0 — 2026-11-02 · 2 commits

[`88703ca`](https://github.com/JLRoper/agent-worktree-gui/commit/88703ca229897bf1a892b5d8e8b2f89908df27fd) · [compare v0.73.9...v0.74.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.9...v0.74.0)

### Added

- feat: the agent card draws its tree's pipeline chip ([`dbccd43`](https://github.com/JLRoper/agent-worktree-gui/commit/dbccd433dc1a84be4e19dc88042e21cb78206556))

### Docs & tests

- test: a gate proves the pipeline chip's three states, red on 0.73.3 ([`88703ca`](https://github.com/JLRoper/agent-worktree-gui/commit/88703ca229897bf1a892b5d8e8b2f89908df27fd))

## v0.73.9 — 2026-11-02 · 1 commit

[`f75164c`](https://github.com/JLRoper/agent-worktree-gui/commit/f75164c0e8e6b5ca06d56dd256ac85867d7d6339) · [compare v0.73.8...v0.73.9](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.8...v0.73.9)

### Other

- Record why a parked turn offered a steer the gateway refused ([`f75164c`](https://github.com/JLRoper/agent-worktree-gui/commit/f75164c0e8e6b5ca06d56dd256ac85867d7d6339))

## v0.73.8 — 2026-11-02 · 1 commit

[`d86ca81`](https://github.com/JLRoper/agent-worktree-gui/commit/d86ca819ebdcf10c6abe8432c6474a2cf0acb82c) · [compare v0.73.7...v0.73.8](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.7...v0.73.8)

### Fixed

- fix: a wake walks the roster to the first assistant whose last run is not failed ([`d86ca81`](https://github.com/JLRoper/agent-worktree-gui/commit/d86ca819ebdcf10c6abe8432c6474a2cf0acb82c))

## v0.73.7 — 2026-11-02 · 1 commit

[`26c3b14`](https://github.com/JLRoper/agent-worktree-gui/commit/26c3b1407c0f8fd31bf93a119d6444257efcc05a) · [compare v0.73.6...v0.73.7](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.6...v0.73.7)

### Fixed

- fix: a narrow reply box wraps its action row instead of breaking its labels (#273) ([`26c3b14`](https://github.com/JLRoper/agent-worktree-gui/commit/26c3b1407c0f8fd31bf93a119d6444257efcc05a))

## v0.73.6 — 2026-11-02 · 1 commit

[`e97291f`](https://github.com/JLRoper/agent-worktree-gui/commit/e97291f71221b1ee526585eeaeb10b31982c3c90) · [compare v0.73.5...v0.73.6](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.5...v0.73.6)

### Other

- Stop the wait-stage paragraph claiming 1h10m fails a card at the 7200s cap (#272) ([`e97291f`](https://github.com/JLRoper/agent-worktree-gui/commit/e97291f71221b1ee526585eeaeb10b31982c3c90))

## v0.73.5 — 2026-11-02 · 1 commit

[`5bd5425`](https://github.com/JLRoper/agent-worktree-gui/commit/5bd5425b2de4093c0d1a5e1e086b624f34ab8afc) · [compare v0.73.4...v0.73.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.4...v0.73.5)

### Docs & tests

- docs: the panel's own pages still quote a 3600s run cap, not the landed 7200 (#271) ([`5bd5425`](https://github.com/JLRoper/agent-worktree-gui/commit/5bd5425b2de4093c0d1a5e1e086b624f34ab8afc))

## v0.73.4 — 2026-11-02 · 2 commits

[`55a8e45`](https://github.com/JLRoper/agent-worktree-gui/commit/55a8e456b6928e1d4be7400edb757a1e0012f5ab) · [compare v0.73.3...v0.73.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.3...v0.73.4)

### Fixed

- fix: raise the panel's run cap to 7200s so a long card is not killed at 60 minutes ([`73a7c92`](https://github.com/JLRoper/agent-worktree-gui/commit/73a7c92da20c1e6d82ef8e1448bb1725e6b119f5))

### Other

- chore: 0.73.4 — the patch over main's 0.73.3 ([`55a8e45`](https://github.com/JLRoper/agent-worktree-gui/commit/55a8e456b6928e1d4be7400edb757a1e0012f5ab))

## v0.73.3 — 2026-11-02 · 4 commits

[`9c15e57`](https://github.com/JLRoper/agent-worktree-gui/commit/9c15e576dc7ea1428ec0f7797dfc0f18c6956a52) · [compare v0.73.2...v0.73.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.2...v0.73.3)

### Fixed

- fix: a cancelled drag puts the card back instead of reordering ([`e927cc4`](https://github.com/JLRoper/agent-worktree-gui/commit/e927cc48fd840c7adfdbc733934ce66849b2b004))
- fix: the turn pager's count holds one line in the docked rail ([`3a0bf33`](https://github.com/JLRoper/agent-worktree-gui/commit/3a0bf3323525a0831aa7c8c611658acf2de10e8d))

### Docs & tests

- test: a gate pins the pager's count to one line in the rail, and fails on main ([`60fa173`](https://github.com/JLRoper/agent-worktree-gui/commit/60fa173015c901c083741e59b860ae4341e34913))

### Other

- chore: 0.73.3 — the patch over main's 0.73.2 ([`9c15e57`](https://github.com/JLRoper/agent-worktree-gui/commit/9c15e576dc7ea1428ec0f7797dfc0f18c6956a52))

## v0.73.2 — 2026-11-02 · 4 commits

[`7d516d3`](https://github.com/JLRoper/agent-worktree-gui/commit/7d516d3bf223a8da7d6a836a6af55ad9cafb2dfc) · [compare v0.73.1...v0.73.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.1...v0.73.2)

### Added

- feat: a task carries its order, and one write reorders the queue ([`6e956c0`](https://github.com/JLRoper/agent-worktree-gui/commit/6e956c0d680953f1a0ed57946ce4e4bbdfeb978a))
- feat: the queue cards drag into the reader's order, blocked by a hold ([`23a14a1`](https://github.com/JLRoper/agent-worktree-gui/commit/23a14a12c27f2eb032169fed04854bbbcc1a0cd8))

### Docs & tests

- test: the drag persisted, the held drop refused, and the click that still opens ([`644aae1`](https://github.com/JLRoper/agent-worktree-gui/commit/644aae13cc117ed5f02bd92223f0676cc1f861f5))

### Other

- chore: 0.73.2 — the patch over main's 0.73.1 ([`7d516d3`](https://github.com/JLRoper/agent-worktree-gui/commit/7d516d3bf223a8da7d6a836a6af55ad9cafb2dfc))

## v0.73.1 — 2026-11-02 · 1 commit

[`dfee4ac`](https://github.com/JLRoper/agent-worktree-gui/commit/dfee4acb2a5c8c7cdb395d096fd8ecf745c30838) · [compare v0.73.0...v0.73.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.73.0...v0.73.1)

### Added

- feat: a SPAWN that names a queue row writes it at the cut ([`dfee4ac`](https://github.com/JLRoper/agent-worktree-gui/commit/dfee4acb2a5c8c7cdb395d096fd8ecf745c30838))

## v0.73.0 — 2026-11-02 · 1 commit

[`178ce9b`](https://github.com/JLRoper/agent-worktree-gui/commit/178ce9b4b896b2e6fa23c718bf52bb85de3b413c) · [compare v0.72.5...v0.73.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.5...v0.73.0)

### Added

- feat: dogfood the assistant chat pane from a headless browser on its own panel ([`178ce9b`](https://github.com/JLRoper/agent-worktree-gui/commit/178ce9b4b896b2e6fa23c718bf52bb85de3b413c))

## v0.72.5 — 2026-11-02 · 2 commits

[`64f5339`](https://github.com/JLRoper/agent-worktree-gui/commit/64f5339c4be30d3cf4b2fc56a2c8339fcda1e58f) · [compare v0.72.4...v0.72.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.4...v0.72.5)

### Fixed

- fix: the Permissions head gives the pill its own column, and every file:line one line ([`fc749cb`](https://github.com/JLRoper/agent-worktree-gui/commit/fc749cb8404e40eab1f05ce48da040fbae43748d))

### Other

- chore: 0.72.5 — the patch over main's 0.72.4 ([`64f5339`](https://github.com/JLRoper/agent-worktree-gui/commit/64f5339c4be30d3cf4b2fc56a2c8339fcda1e58f))

## v0.72.4 — 2026-11-02 · 3 commits

[`2d24432`](https://github.com/JLRoper/agent-worktree-gui/commit/2d24432d3a3f5c8bfaf3e1395851b5a208ba19af) · [compare v0.72.3...v0.72.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.3...v0.72.4)

### Fixed

- fix: a TODO tail only rides a run whose directory is a tree ([`edf3e67`](https://github.com/JLRoper/agent-worktree-gui/commit/edf3e6769aed0e2c528b3c9277c37f4d8ea797e9))

### Docs & tests

- test: a state dir and a tree-less directory get no TODO tail, a real tree keeps it ([`c1a2cea`](https://github.com/JLRoper/agent-worktree-gui/commit/c1a2ceae5450c224f0f9af3c245fe36dffc3fec4))

### Other

- chore: 0.72.4 — the patch over main's 0.72.3 ([`2d24432`](https://github.com/JLRoper/agent-worktree-gui/commit/2d24432d3a3f5c8bfaf3e1395851b5a208ba19af))

## v0.72.3 — 2026-11-02 · 1 commit

[`1a8efc0`](https://github.com/JLRoper/agent-worktree-gui/commit/1a8efc05af045b178e9c76d0c2c031aa7b2b2775) · [compare v0.72.2...v0.72.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.2...v0.72.3)

### Changed

- style: queue rows are cards, and "unowned" is gone ([`1a8efc0`](https://github.com/JLRoper/agent-worktree-gui/commit/1a8efc05af045b178e9c76d0c2c031aa7b2b2775))

## v0.72.2 — 2026-11-02 · 2 commits

[`2d45d6c`](https://github.com/JLRoper/agent-worktree-gui/commit/2d45d6cdb432c5794efcf130e3ac8327b93439e8) · [compare v0.72.1...v0.72.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.1...v0.72.2)

### Fixed

- fix: a park carries a testable hold, and a lane orders rows that share a file ([`c51ebbc`](https://github.com/JLRoper/agent-worktree-gui/commit/c51ebbc0bd31c9d9d0c485ebe3e18abb66c9bb2c))

### Other

- chore: 0.72.2 — the patch over main's 0.72.1 ([`2d45d6c`](https://github.com/JLRoper/agent-worktree-gui/commit/2d45d6cdb432c5794efcf130e3ac8327b93439e8))

## v0.72.1 — 2026-11-02 · 2 commits

[`02f15c3`](https://github.com/JLRoper/agent-worktree-gui/commit/02f15c33e0b01005d330060853ee6cc4895a1934) · [compare v0.72.0...v0.72.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.72.0...v0.72.1)

### Fixed

- fix: an attached file on the reader's message reaches the worker a SPAWN starts ([`02f15c3`](https://github.com/JLRoper/agent-worktree-gui/commit/02f15c33e0b01005d330060853ee6cc4895a1934))

### Docs & tests

- test: the tiered collapse, five presses named, and five real keydowns on a page ([`7a3eca7`](https://github.com/JLRoper/agent-worktree-gui/commit/7a3eca7006859dd277cd35e0f3a1e77f7292e43b))

## v0.72.0 — 2026-11-02 · 1 commit

[`23b8b12`](https://github.com/JLRoper/agent-worktree-gui/commit/23b8b126aee2704a1e92ae687cb8cd8c40c86e3d) · [compare v0.71.2...v0.72.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.71.2...v0.72.0)

### Fixed

- fix: Ctrl+[ folds one tier per press, from the lowest open tier up ([`23b8b12`](https://github.com/JLRoper/agent-worktree-gui/commit/23b8b126aee2704a1e92ae687cb8cd8c40c86e3d))

## v0.71.2 — 2026-11-02 · 3 commits

[`8eb2bf0`](https://github.com/JLRoper/agent-worktree-gui/commit/8eb2bf0f55ab0f84e7e4d24d1814eda65870809a) · [compare v0.71.1...v0.71.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.71.1...v0.71.2)

### Fixed

- fix: a refused wake gives the finish's claim back ([`76480fb`](https://github.com/JLRoper/agent-worktree-gui/commit/76480fb4eb4ee2498e4e6fdfd802f2525cf35f75))

### Docs & tests

- test: the refused wake, the same finish, and the claim that was unpaid ([`b0b2d9e`](https://github.com/JLRoper/agent-worktree-gui/commit/b0b2d9ee1e68502373809f80478aa0479abd1e62))

### Other

- chore: 0.71.2 — the patch over main's 0.71.1 ([`8eb2bf0`](https://github.com/JLRoper/agent-worktree-gui/commit/8eb2bf0f55ab0f84e7e4d24d1814eda65870809a))

## v0.71.1 — 2026-11-02 · 1 commit

[`c8087f4`](https://github.com/JLRoper/agent-worktree-gui/commit/c8087f4fcd43cd41af387bde26833410607fd71a) · [compare v0.71.0...v0.71.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.71.0...v0.71.1)

### Fixed

- fix: the review card's Keep is the full-width bar, above Unwind ([`c8087f4`](https://github.com/JLRoper/agent-worktree-gui/commit/c8087f4fcd43cd41af387bde26833410607fd71a))

## v0.71.0 — 2026-11-02 · 3 commits

[`c57001b`](https://github.com/JLRoper/agent-worktree-gui/commit/c57001b832cad18d68963e26d090d3ab3881c376) · [compare v0.70.2...v0.71.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.70.2...v0.71.0)

### Added

- feat: a parent collapsed for N seconds minimizes every card under it ([`c57001b`](https://github.com/JLRoper/agent-worktree-gui/commit/c57001b832cad18d68963e26d090d3ab3881c376))

### Docs & tests

- docs: a queue row parks with a hold, and releases when the hold stops being true ([`e311c79`](https://github.com/JLRoper/agent-worktree-gui/commit/e311c79e27554232910b28900aee53a999f1c92f))
- test: the collapse cascade on fake timers, and the page driven both ways ([`ab9a323`](https://github.com/JLRoper/agent-worktree-gui/commit/ab9a323486ba5cd7e1ce5816d4e139940a945ef4))

## v0.70.2 — 2026-11-02 · 1 commit

[`b959957`](https://github.com/JLRoper/agent-worktree-gui/commit/b95995701ba6bdc855680f4bd9ebfe753036d3e4) · [compare v0.70.1...v0.70.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.70.1...v0.70.2)

### Fixed

- fix: the board digest stops riding every turn ([`b959957`](https://github.com/JLRoper/agent-worktree-gui/commit/b95995701ba6bdc855680f4bd9ebfe753036d3e4))

## v0.70.1 — 2026-11-02 · 1 commit

[`01947d6`](https://github.com/JLRoper/agent-worktree-gui/commit/01947d65cbe97eae3d86b883bdfedf8c279e4e44) · [compare v0.70.0...v0.70.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.70.0...v0.70.1)

### Fixed

- fix: the Permissions tab reads the config this instance booted on ([`01947d6`](https://github.com/JLRoper/agent-worktree-gui/commit/01947d65cbe97eae3d86b883bdfedf8c279e4e44))

## v0.70.0 — 2026-11-02 · 1 commit

[`a12c737`](https://github.com/JLRoper/agent-worktree-gui/commit/a12c7375fdce5c0bec0508275f68bd000c50c807) · [compare v0.69.3...v0.70.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.69.3...v0.70.0)

### Added

- feat: Permissions reads what is in force, and where it is written ([`a12c737`](https://github.com/JLRoper/agent-worktree-gui/commit/a12c7375fdce5c0bec0508275f68bd000c50c807))

## v0.69.3 — 2026-11-02 · 2 commits

[`9b253cf`](https://github.com/JLRoper/agent-worktree-gui/commit/9b253cfa3923057cb44f7ef897b60b331904604a) · [compare v0.69.2...v0.69.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.69.2...v0.69.3)

### Fixed

- fix: the long tier is sent once a session, not on every turn ([`d48597f`](https://github.com/JLRoper/agent-worktree-gui/commit/d48597f101e6451ed0a48ab72bf0742a2c683956))

### Other

- tools: measure what a turn's preamble costs on a sandbox panel ([`9b253cf`](https://github.com/JLRoper/agent-worktree-gui/commit/9b253cfa3923057cb44f7ef897b60b331904604a))

## v0.69.2 — 2026-11-02 · 1 commit

[`07ae700`](https://github.com/JLRoper/agent-worktree-gui/commit/07ae700e82c2b65374a629acae5349a58a253d1d) · [compare v0.69.1...v0.69.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.69.1...v0.69.2)

### Other

- Make the wake budget cover sweeps and never an event ([`07ae700`](https://github.com/JLRoper/agent-worktree-gui/commit/07ae700e82c2b65374a629acae5349a58a253d1d))

## v0.69.1 — 2026-11-02 · 1 commit

[`8a2b170`](https://github.com/JLRoper/agent-worktree-gui/commit/8a2b170000f6ab4be80de1f152a6b7420185ee5b) · [compare v0.69.0...v0.69.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.69.0...v0.69.1)

### Docs & tests

- docs: what a sweep is, and why an event is never one ([`8a2b170`](https://github.com/JLRoper/agent-worktree-gui/commit/8a2b170000f6ab4be80de1f152a6b7420185ee5b))

## v0.69.0 — 2026-11-02 · 1 commit

[`c2f48aa`](https://github.com/JLRoper/agent-worktree-gui/commit/c2f48aaa2e97061979ff1d9a49c5c8ddef82b145) · [compare v0.68.10...v0.69.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.10...v0.69.0)

### Fixed

- fix: the controls own the head's corner, the name owns the cwd row ([`c2f48aa`](https://github.com/JLRoper/agent-worktree-gui/commit/c2f48aaa2e97061979ff1d9a49c5c8ddef82b145))

## v0.68.10 — 2026-11-02 · 2 commits

[`cee444f`](https://github.com/JLRoper/agent-worktree-gui/commit/cee444f4b4e10a3f784bca1822e0189c62153dba) · [compare v0.68.9...v0.68.10](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.9...v0.68.10)

### Docs & tests

- docs: what the gateway spends, measured on the live board ([`6616867`](https://github.com/JLRoper/agent-worktree-gui/commit/661686746629c6165db703577d87b8d60842df71))
- docs: the three gateway changes, with event wakes left uncapped ([`cee444f`](https://github.com/JLRoper/agent-worktree-gui/commit/cee444f4b4e10a3f784bca1822e0189c62153dba))

## v0.68.9 — 2026-11-02 · 1 commit

[`1036a38`](https://github.com/JLRoper/agent-worktree-gui/commit/1036a381e8a1abb5918804e446d10b27ed9df903) · [compare v0.68.8...v0.68.9](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.8...v0.68.9)

### Fixed

- fix: the Settings tab strip reads at a glance, not at 9.5px ([`1036a38`](https://github.com/JLRoper/agent-worktree-gui/commit/1036a381e8a1abb5918804e446d10b27ed9df903))

## v0.68.8 — 2026-11-02 · 2 commits

[`12f915e`](https://github.com/JLRoper/agent-worktree-gui/commit/12f915e5f6d8f1c84f6c1bc3d73f73c7b01a16bf) · [compare v0.68.7...v0.68.8](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.7...v0.68.8)

### Docs & tests

- docs: cost the stage-contract integration and its order ([`7ccdc76`](https://github.com/JLRoper/agent-worktree-gui/commit/7ccdc7649de8270addf78a25fbb016399620fbad))
- docs: reconcile a second independent pass on the stage contract ([`12f915e`](https://github.com/JLRoper/agent-worktree-gui/commit/12f915e5f6d8f1c84f6c1bc3d73f73c7b01a16bf))

## v0.68.7 — 2026-11-02 · 1 commit

[`5d58d21`](https://github.com/JLRoper/agent-worktree-gui/commit/5d58d213cc1e803781a94d2e47889a3223ab5587) · [compare v0.68.6...v0.68.7](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.6...v0.68.7)

### Docs & tests

- docs: what a stage hands its agent, and what a run actually receives ([`5d58d21`](https://github.com/JLRoper/agent-worktree-gui/commit/5d58d213cc1e803781a94d2e47889a3223ab5587))

## v0.68.6 — 2026-11-02 · 2 commits

[`9d4e9b8`](https://github.com/JLRoper/agent-worktree-gui/commit/9d4e9b823f7cca1f3a60a6078bb3c64e7c447b61) · [compare v0.68.5...v0.68.6](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.5...v0.68.6)

### Docs & tests

- test: the husk, the unregistered path and the live cwd, failing-first ([`1251c56`](https://github.com/JLRoper/agent-worktree-gui/commit/1251c567749ed0e40c41b4bb01ff94f5df09ca3a))
- docs: the stage contract against the panel's pipeline model ([`9d4e9b8`](https://github.com/JLRoper/agent-worktree-gui/commit/9d4e9b823f7cca1f3a60a6078bb3c64e7c447b61))

## v0.68.5 — 2026-11-02 · 1 commit

[`5f110b8`](https://github.com/JLRoper/agent-worktree-gui/commit/5f110b8f9f4e731bc14516487a967b6ac7e8fd2d) · [compare v0.68.4...v0.68.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.4...v0.68.5)

### Fixed

- fix: a husk is tree gone, and a live tree is never offered for deletion ([`5f110b8`](https://github.com/JLRoper/agent-worktree-gui/commit/5f110b8f9f4e731bc14516487a967b6ac7e8fd2d))

## v0.68.4 — 2026-11-02 · 1 commit

[`b4ee813`](https://github.com/JLRoper/agent-worktree-gui/commit/b4ee8132f0a65209b4eabc30e5de652c7134909f) · [compare v0.68.3...v0.68.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.3...v0.68.4)

### Fixed

- fix: the child cut writes its rung, and a padded hole is still a hole ([`b4ee813`](https://github.com/JLRoper/agent-worktree-gui/commit/b4ee8132f0a65209b4eabc30e5de652c7134909f))

## v0.68.3 — 2026-11-02 · 1 commit

[`a0ecde3`](https://github.com/JLRoper/agent-worktree-gui/commit/a0ecde3ca06942e6f0d29f036f183414450fcd8b) · [compare v0.68.2...v0.68.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.2...v0.68.3)

### Added

- feat: draw the pipeline catalogue as one self-contained page ([`a0ecde3`](https://github.com/JLRoper/agent-worktree-gui/commit/a0ecde3ca06942e6f0d29f036f183414450fcd8b))

## v0.68.2 — 2026-11-02 · 1 commit

[`e0ae8a4`](https://github.com/JLRoper/agent-worktree-gui/commit/e0ae8a42c87958b022c92a0b90f7c8d017d17081) · [compare v0.68.1...v0.68.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.1...v0.68.2)

### Fixed

- fix: the four P0 findings in the pipelines audit ([`e0ae8a4`](https://github.com/JLRoper/agent-worktree-gui/commit/e0ae8a42c87958b022c92a0b90f7c8d017d17081))

## v0.68.1 — 2026-11-02 · 2 commits

[`1cb8773`](https://github.com/JLRoper/agent-worktree-gui/commit/1cb87731dddcfdfff1b954540aca2534c4f7844c) · [compare v0.68.0...v0.68.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.68.0...v0.68.1)

### Docs & tests

- test: the skills gate drives the grouping, its counts, its folds and its filter ([`55eb271`](https://github.com/JLRoper/agent-worktree-gui/commit/55eb2713c753928e445b5617e53865f9a2dcebd0))
- docs: add the child-cut and spaced-hole P0s to the pipeline audit ([`1cb8773`](https://github.com/JLRoper/agent-worktree-gui/commit/1cb87731dddcfdfff1b954540aca2534c4f7844c))

## v0.68.0 — 2026-11-02 · 1 commit

[`c879e30`](https://github.com/JLRoper/agent-worktree-gui/commit/c879e303e8e4e1cd41f6a63b7763c07798689fbc) · [compare v0.67.6...v0.68.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.6...v0.68.0)

### Added

- feat: the Skills tab groups by source then category, folds both, and filters ([`c879e30`](https://github.com/JLRoper/agent-worktree-gui/commit/c879e303e8e4e1cd41f6a63b7763c07798689fbc))

## v0.67.6 — 2026-11-02 · 1 commit

[`d34794b`](https://github.com/JLRoper/agent-worktree-gui/commit/d34794b5baf2f0795d085476411c35b101b3200e) · [compare v0.67.5...v0.67.6](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.5...v0.67.6)

### Docs & tests

- docs: audit the pipeline data model against its spec ([`d34794b`](https://github.com/JLRoper/agent-worktree-gui/commit/d34794b5baf2f0795d085476411c35b101b3200e))

## v0.67.5 — 2026-11-02 · 1 commit

[`804ed4e`](https://github.com/JLRoper/agent-worktree-gui/commit/804ed4e3bcef19ee7836235a935b85a2e8fe7822) · [compare v0.67.4...v0.67.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.4...v0.67.5)

### Added

- feat: the pipeline catalogue, its ladder, and the record a cut writes (#234) ([`804ed4e`](https://github.com/JLRoper/agent-worktree-gui/commit/804ed4e3bcef19ee7836235a935b85a2e8fe7822))

## v0.67.4 — 2026-11-02 · 1 commit

[`b524da9`](https://github.com/JLRoper/agent-worktree-gui/commit/b524da971b6027ff4e07aef687b14198c10bc5a4) · [compare v0.67.3...v0.67.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.3...v0.67.4)

### Docs & tests

- docs: write the per-project pipeline design down as one page ([`b524da9`](https://github.com/JLRoper/agent-worktree-gui/commit/b524da971b6027ff4e07aef687b14198c10bc5a4))

## v0.67.3 — 2026-11-02 · 1 commit

[`7120159`](https://github.com/JLRoper/agent-worktree-gui/commit/71201595d35031cffa908acdb869e43bac003f31) · [compare v0.67.2...v0.67.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.2...v0.67.3)

### Fixed

- fix: the card names the tree's project, and the run id rides the cwd line ([`7120159`](https://github.com/JLRoper/agent-worktree-gui/commit/71201595d35031cffa908acdb869e43bac003f31))

## v0.67.2 — 2026-11-02 · 1 commit

[`b62ab17`](https://github.com/JLRoper/agent-worktree-gui/commit/b62ab179885b4b8f8ef8645c01ebf83b11252664) · [compare v0.67.1...v0.67.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.1...v0.67.2)

### Docs & tests

- docs: audit every local wtgui/* branch — 24 deleted, 46 kept ([`b62ab17`](https://github.com/JLRoper/agent-worktree-gui/commit/b62ab179885b4b8f8ef8645c01ebf83b11252664))

## v0.67.1 — 2026-11-02 · 1 commit

[`ac66a3a`](https://github.com/JLRoper/agent-worktree-gui/commit/ac66a3a648b1ba62829842188035a6b0470e3e5f) · [compare v0.67.0...v0.67.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.67.0...v0.67.1)

### Fixed

- fix: a restart for a version already served is refused, and a stale wait cannot replay ([`ac66a3a`](https://github.com/JLRoper/agent-worktree-gui/commit/ac66a3a648b1ba62829842188035a6b0470e3e5f))

## v0.67.0 — 2026-11-02 · 1 commit

[`68445de`](https://github.com/JLRoper/agent-worktree-gui/commit/68445de77f06c3648a02cddf96b220136e54b981) · [compare v0.66.1...v0.67.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.66.1...v0.67.0)

### Added

- feat: the approvals dock counts what is pending and reviews the writes nobody was asked about ([`68445de`](https://github.com/JLRoper/agent-worktree-gui/commit/68445de77f06c3648a02cddf96b220136e54b981))

## v0.66.1 — 2026-11-02 · 1 commit

[`b066acd`](https://github.com/JLRoper/agent-worktree-gui/commit/b066acd9f80ca98253c28ce390b2fff5e8080a26) · [compare v0.66.0...v0.66.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.66.0...v0.66.1)

### Fixed

- fix: a refused steer is said plainly — it never becomes a queued reply ([`b066acd`](https://github.com/JLRoper/agent-worktree-gui/commit/b066acd9f80ca98253c28ce390b2fff5e8080a26))

## v0.66.0 — 2026-11-02 · 3 commits

[`f7a2202`](https://github.com/JLRoper/agent-worktree-gui/commit/f7a2202af77bf9d14657acbcb82771a1db95c697) · [compare v0.65.0...v0.66.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.65.0...v0.66.0)

### Added

- feat: Settings gains a Skills tab — every root, every SKILL.md, read only ([`f7a2202`](https://github.com/JLRoper/agent-worktree-gui/commit/f7a2202af77bf9d14657acbcb82771a1db95c697))

### Fixed

- fix: a green note is not cut short by the red bar's clock it replaces ([`f1455cc`](https://github.com/JLRoper/agent-worktree-gui/commit/f1455cc51cc2c319cb57f0423dd6ad00f7d6e65a))

### Docs & tests

- test: gate the banner's clock on both sides of the pause ([`b297d2d`](https://github.com/JLRoper/agent-worktree-gui/commit/b297d2d37f5dde5198b59067ab013f140eaee27d))

## v0.65.0 — 2026-11-02 · 1 commit

[`861328c`](https://github.com/JLRoper/agent-worktree-gui/commit/861328ccba1c009789104d52dc07609414d1a39e) · [compare v0.64.0...v0.65.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.64.0...v0.65.0)

### Added

- feat: a red failure banner hides itself after the Board tab's seconds ([`861328c`](https://github.com/JLRoper/agent-worktree-gui/commit/861328ccba1c009789104d52dc07609414d1a39e))

## v0.64.0 — 2026-11-02 · 2 commits

[`61a6403`](https://github.com/JLRoper/agent-worktree-gui/commit/61a6403ac3aef39dc35a87bc1cc1c0d7e3f5b1a3) · [compare v0.63.0...v0.64.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.63.0...v0.64.0)

### Added

- feat: Settings is a tab strip — one tab per group, one panel at a time ([`61a6403`](https://github.com/JLRoper/agent-worktree-gui/commit/61a6403ac3aef39dc35a87bc1cc1c0d7e3f5b1a3))

### Docs & tests

- test: the new-project route and the folder's + , proved over HTTP and in Chromium ([`d035989`](https://github.com/JLRoper/agent-worktree-gui/commit/d035989cc1a90be514fc2d26015758d1573b5dbc))

## v0.63.0 — 2026-11-02 · 1 commit

[`9127b8d`](https://github.com/JLRoper/agent-worktree-gui/commit/9127b8ddbc2548efd7da0d0290caee7775d55415) · [compare v0.62.3...v0.63.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.62.3...v0.63.0)

### Added

- feat: the folder's + makes a new local git project, on main with one commit ([`9127b8d`](https://github.com/JLRoper/agent-worktree-gui/commit/9127b8ddbc2548efd7da0d0290caee7775d55415))

## v0.62.3 — 2026-11-02 · 1 commit

[`b5fe7a0`](https://github.com/JLRoper/agent-worktree-gui/commit/b5fe7a0d06cf1e1bc7d3b4f9079168c0ed857b50) · [compare v0.62.2...v0.62.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.62.2...v0.62.3)

### Fixed

- fix: every assistant's finished turn is harvested, and COMPLETE asks stay its own ([`b5fe7a0`](https://github.com/JLRoper/agent-worktree-gui/commit/b5fe7a0d06cf1e1bc7d3b4f9079168c0ed857b50))

## v0.62.2 — 2026-11-02 · 1 commit

[`69d10e3`](https://github.com/JLRoper/agent-worktree-gui/commit/69d10e3c53ffed31fbc1d499de337bc9842ed227) · [compare v0.62.1...v0.62.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.62.1...v0.62.2)

### Fixed

- fix: a reply never starts a run in a tree that is not its own ([`69d10e3`](https://github.com/JLRoper/agent-worktree-gui/commit/69d10e3c53ffed31fbc1d499de337bc9842ed227))

## v0.62.1 — 2026-11-02 · 1 commit

[`4294879`](https://github.com/JLRoper/agent-worktree-gui/commit/4294879ee752f4b6c35364dfa1c791b126993bcf) · [compare v0.62.0...v0.62.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.62.0...v0.62.1)

### Fixed

- fix: a released tree's leftover folder reports RELEASED, not the reader's dirt ([`4294879`](https://github.com/JLRoper/agent-worktree-gui/commit/4294879ee752f4b6c35364dfa1c791b126993bcf))

## v0.62.0 — 2026-11-02 · 1 commit

[`8aee64a`](https://github.com/JLRoper/agent-worktree-gui/commit/8aee64a53848985b1713e8f8c402a205a1d688cc) · [compare v0.61.0...v0.62.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.61.0...v0.62.0)

### Fixed

- fix: the intro box's Send reaches the server again, for every assistant ([`8aee64a`](https://github.com/JLRoper/agent-worktree-gui/commit/8aee64a53848985b1713e8f8c402a205a1d688cc))

## v0.61.0 — 2026-11-02 · 1 commit

[`2089794`](https://github.com/JLRoper/agent-worktree-gui/commit/20897941526343600955c0ac6cc6ca2a981dee89) · [compare v0.60.1...v0.61.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.60.1...v0.61.0)

### Added

- feat: the Settings panel is a window — drag its head, size it from the corner ([`2089794`](https://github.com/JLRoper/agent-worktree-gui/commit/20897941526343600955c0ac6cc6ca2a981dee89))

## v0.60.1 — 2026-11-02 · 3 commits

[`6765944`](https://github.com/JLRoper/agent-worktree-gui/commit/67659448166b84eaac431f3adaf0e069286461a9) · [compare v0.60.0...v0.60.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.60.0...v0.60.1)

### Fixed

- fix: a boot replay does not cut a tree for a debt it already settled ([`7d9b387`](https://github.com/JLRoper/agent-worktree-gui/commit/7d9b387ecf34b8aadb2ab232e7c1ff0e4444f301))

### Docs & tests

- test: the restart gate replays a debt the panel recorded, not one this file seeded ([`56d8cdc`](https://github.com/JLRoper/agent-worktree-gui/commit/56d8cdc6d5b446a190199a1a10244060fd4da1d4))
- docs: what the three replay debts were, and the version 0.60.1 patch ([`6765944`](https://github.com/JLRoper/agent-worktree-gui/commit/67659448166b84eaac431f3adaf0e069286461a9))

## v0.60.0 — 2026-11-02 · 1 commit

[`7a9959a`](https://github.com/JLRoper/agent-worktree-gui/commit/7a9959afa87635df45edebccf4bd26a072a8f7ca) · [compare v0.59.0...v0.60.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.59.0...v0.60.0)

### Added

- feat: an assistant's pane is docked or floating — its own setting, docked by default ([`7a9959a`](https://github.com/JLRoper/agent-worktree-gui/commit/7a9959afa87635df45edebccf4bd26a072a8f7ca))

## v0.59.0 — 2026-11-02 · 2 commits

[`df3b95d`](https://github.com/JLRoper/agent-worktree-gui/commit/df3b95dbd611c333f4691c4ff5c28ae525580b82) · [compare v0.58.3...v0.59.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.58.3...v0.59.0)

### Fixed

- fix: a boot replay settles a debt whose tree is gone, not only one whose work landed ([`df3b95d`](https://github.com/JLRoper/agent-worktree-gui/commit/df3b95dbd611c333f4691c4ff5c28ae525580b82))

### Docs & tests

- docs: the collapsed row's identity line, with the before/after snapshots ([`0119adb`](https://github.com/JLRoper/agent-worktree-gui/commit/0119adbed4742c2518baa2aecc3bf133fa8b683d))

## v0.58.3 — 2026-11-02 · 1 commit

[`697881f`](https://github.com/JLRoper/agent-worktree-gui/commit/697881f042dc91e8b53318a7fee5d47e068acd96) · [compare v0.58.2...v0.58.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.58.2...v0.58.3)

### Fixed

- fix: a minimized card reads cwd, then the name, then its buttons ([`697881f`](https://github.com/JLRoper/agent-worktree-gui/commit/697881f042dc91e8b53318a7fee5d47e068acd96))

## v0.58.2 — 2026-11-02 · 1 commit

[`18b6a4f`](https://github.com/JLRoper/agent-worktree-gui/commit/18b6a4f9696c3946f99c34bacf932925a40872da) · [compare v0.58.1...v0.58.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.58.1...v0.58.2)

### Fixed

- fix: the banner floats under the measured topbar instead of shoving the board ([`18b6a4f`](https://github.com/JLRoper/agent-worktree-gui/commit/18b6a4f9696c3946f99c34bacf932925a40872da))

## v0.58.1 — 2026-11-02 · 2 commits

[`e14e7b7`](https://github.com/JLRoper/agent-worktree-gui/commit/e14e7b7b8e0ea5cfd17973ca5328b4f1f7fae8de) · [compare v0.58.0...v0.58.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.58.0...v0.58.1)

### Added

- feat: a restart needs a reason, a wait can be cancelled, and a landed brief is not replayed ([`e14e7b7`](https://github.com/JLRoper/agent-worktree-gui/commit/e14e7b7b8e0ea5cfd17973ca5328b4f1f7fae8de))

### Docs & tests

- test: the queue gate reads the sub-rows the row actually draws, and scopes the glyphs to it ([`e7e8a5a`](https://github.com/JLRoper/agent-worktree-gui/commit/e7e8a5ae820a0d1e790744a07f249b5294c4a022))

## v0.58.0 — 2026-11-02 · 1 commit

[`23cbac9`](https://github.com/JLRoper/agent-worktree-gui/commit/23cbac9b921b4d11158ee911e6240a7cef0ea003) · [compare v0.57.1...v0.58.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.57.1...v0.58.0)

### Added

- feat: the queue row is a console row — one sub-row per agent, glyph presses, a Move popover ([`23cbac9`](https://github.com/JLRoper/agent-worktree-gui/commit/23cbac9b921b4d11158ee911e6240a7cef0ea003))

## v0.57.1 — 2026-11-02 · 1 commit

[`29217b1`](https://github.com/JLRoper/agent-worktree-gui/commit/29217b1e5ca50b57c07381f46654ad9fbe500aff) · [compare v0.57.0...v0.57.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.57.0...v0.57.1)

### Added

- feat: remove the Role tab's whitelists and give each assistant its own Worktrees sub-tab ([`29217b1`](https://github.com/JLRoper/agent-worktree-gui/commit/29217b1e5ca50b57c07381f46654ad9fbe500aff))

## v0.57.0 — 2026-11-02 · 1 commit

[`25b3ea3`](https://github.com/JLRoper/agent-worktree-gui/commit/25b3ea39ce061494dfb2a4ec3930db3b1f7a874f) · [compare v0.56.5...v0.57.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.5...v0.57.0)

### Added

- feat: two assistants run at once, each on its own thread, tree and queue ([`25b3ea3`](https://github.com/JLRoper/agent-worktree-gui/commit/25b3ea39ce061494dfb2a4ec3930db3b1f7a874f))

## v0.56.5 — 2026-11-02 · 1 commit

[`1a0fb98`](https://github.com/JLRoper/agent-worktree-gui/commit/1a0fb98d937be6024661c313aa8b72d6df76278e) · [compare v0.56.4...v0.56.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.4...v0.56.5)

### Fixed

- fix: a Move hands the task to the other assistant's file, and the queue has a real end-to-end gate ([`1a0fb98`](https://github.com/JLRoper/agent-worktree-gui/commit/1a0fb98d937be6024661c313aa8b72d6df76278e))

## v0.56.4 — 2026-11-02 · 2 commits

[`e08f9f0`](https://github.com/JLRoper/agent-worktree-gui/commit/e08f9f01145d5f5981f12141e33a3e9c906d3f03) · [compare v0.56.3...v0.56.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.3...v0.56.4)

### Fixed

- fix: every queue digest line carries state, thread, tree, PR and why it is not going ([`4b7fd15`](https://github.com/JLRoper/agent-worktree-gui/commit/4b7fd15a954a41f7a29eb1ff48f0bff6726f5e8f))
- fix: the preamble leads with the queue, and says a restart re-attaches runs ([`e08f9f0`](https://github.com/JLRoper/agent-worktree-gui/commit/e08f9f01145d5f5981f12141e33a3e9c906d3f03))

## v0.56.3 — 2026-11-02 · 1 commit

[`e92243b`](https://github.com/JLRoper/agent-worktree-gui/commit/e92243b9ffddbe556a31111f55124c6f83c61816) · [compare v0.56.2...v0.56.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.2...v0.56.3)

### Fixed

- fix: the chart fits the board when the assistant rail opens, and the owner column is a tag ([`e92243b`](https://github.com/JLRoper/agent-worktree-gui/commit/e92243b9ffddbe556a31111f55124c6f83c61816))

## v0.56.2 — 2026-11-02 · 2 commits

[`04db63f`](https://github.com/JLRoper/agent-worktree-gui/commit/04db63ff2d8e913ee13b393ea9daf88fbaae5592) · [compare v0.56.1...v0.56.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.1...v0.56.2)

### Docs & tests

- docs: 0.56.1 - patch: the owner record carries the row-event fix and the re-check at 0.56.0 ([`1929e4d`](https://github.com/JLRoper/agent-worktree-gui/commit/1929e4d1f278d832153d028c5eeaa398a49117de))
- docs: 0.56.2 - patch: re-derive the app.js split plan at 0.56.1 ([`04db63f`](https://github.com/JLRoper/agent-worktree-gui/commit/04db63ff2d8e913ee13b393ea9daf88fbaae5592))

## v0.56.1 — 2026-11-02 · 2 commits

[`f94e286`](https://github.com/JLRoper/agent-worktree-gui/commit/f94e286dfc19f7e9d96cb73fcc2f8409da12998e) · [compare v0.56.0...v0.56.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.56.0...v0.56.1)

### Fixed

- fix: a tree's first row event carries its owner, so the column cannot blank on its own ([`f94e286`](https://github.com/JLRoper/agent-worktree-gui/commit/f94e286dfc19f7e9d96cb73fcc2f8409da12998e))

### Docs & tests

- docs: 0.56.0 - the per-assistant queue re-checked at 0.55.0, with the browser gate it was missing ([`e379dc5`](https://github.com/JLRoper/agent-worktree-gui/commit/e379dc5acfb5ef65738a3b50021685bb2c89f5e3))

## v0.56.0 — 2026-11-02 · 2 commits

[`c503b74`](https://github.com/JLRoper/agent-worktree-gui/commit/c503b74de302a51ea7f5a79352c155c4305e15da) · [compare v0.55.0...v0.56.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.55.0...v0.56.0)

### Added

- feat: a browser gate for the Queue sub-tab's four markers ([`c503b74`](https://github.com/JLRoper/agent-worktree-gui/commit/c503b74de302a51ea7f5a79352c155c4305e15da))

### Fixed

- fix: a new assistant's queue file is seeded when it is created ([`4b0f8e8`](https://github.com/JLRoper/agent-worktree-gui/commit/4b0f8e8234092fc3a12d578ef88a5dfa414b5641))

## v0.55.0 — 2026-11-02 · 1 commit

[`75a89f4`](https://github.com/JLRoper/agent-worktree-gui/commit/75a89f466496caae6611990b3aad6d755f023c89) · [compare v0.54.0...v0.55.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.54.0...v0.55.0)

### Added

- feat: the assistant is a docked right rail, not a floating window ([`75a89f4`](https://github.com/JLRoper/agent-worktree-gui/commit/75a89f466496caae6611990b3aad6d755f023c89))

## v0.54.0 — 2026-11-02 · 1 commit

[`2a0a96f`](https://github.com/JLRoper/agent-worktree-gui/commit/2a0a96ff20841d7bad900b466885682360fe3ffe) · [compare v0.53.4...v0.54.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.53.4...v0.54.0)

### Fixed

- fix: the queue pane stops re-arming its own read, and drives its own assistant ([`2a0a96f`](https://github.com/JLRoper/agent-worktree-gui/commit/2a0a96ff20841d7bad900b466885682360fe3ffe))

## v0.53.4 — 2026-11-02 · 1 commit

[`71e188f`](https://github.com/JLRoper/agent-worktree-gui/commit/71e188fcc73655b31acd615aa7ce732e5faf0ae8) · [compare v0.53.3...v0.53.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.53.3...v0.53.4)

### Docs & tests

- docs: 0.53.4 - patch: re-derive the app.js split plan at 0.53.2 ([`71e188f`](https://github.com/JLRoper/agent-worktree-gui/commit/71e188fcc73655b31acd615aa7ce732e5faf0ae8))

## v0.53.3 — 2026-11-02 · 2 commits

[`28bad77`](https://github.com/JLRoper/agent-worktree-gui/commit/28bad77b9cf46d98b34ea3519588111a810faa19) · [compare v0.53.2...v0.53.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.53.2...v0.53.3)

### Fixed

- fix: the sub-tab gate follows the Queue tab that landed after it ([`bb9b8eb`](https://github.com/JLRoper/agent-worktree-gui/commit/bb9b8eb1e7c251fdca2a688e697b7cb5d8502f7a))

### Docs & tests

- docs: 0.53.3 - patch: the settings split re-checked at 0.53.2 ([`28bad77`](https://github.com/JLRoper/agent-worktree-gui/commit/28bad77b9cf46d98b34ea3519588111a810faa19))

## v0.53.2 — 2026-11-01 · 2 commits

[`622940f`](https://github.com/JLRoper/agent-worktree-gui/commit/622940f1ff17d2c34a3bbb9e5ec3b00c474a9811) · [compare v0.53.1...v0.53.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.53.1...v0.53.2)

### Fixed

- fix: the owner column names the assistant, with its role in the tooltip ([`622940f`](https://github.com/JLRoper/agent-worktree-gui/commit/622940f1ff17d2c34a3bbb9e5ec3b00c474a9811))

### Docs & tests

- docs: 0.53.1 - patch: one console size for the console's text, re-checked at 0.53.0 ([`6438642`](https://github.com/JLRoper/agent-worktree-gui/commit/6438642de3a7d722fa87503e031142c7fd90eb17))

## v0.53.1 — 2026-11-01 · 1 commit

[`23bdd10`](https://github.com/JLRoper/agent-worktree-gui/commit/23bdd104e7b88ababe15c95e88ac27cc3bf38218) · [compare v0.53.0...v0.53.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.53.0...v0.53.1)

### Fixed

- fix: Display's tooltip stops promising Thinking text a size of its own ([`23bdd10`](https://github.com/JLRoper/agent-worktree-gui/commit/23bdd104e7b88ababe15c95e88ac27cc3bf38218))

## v0.53.0 — 2026-11-01 · 1 commit

[`935bfc4`](https://github.com/JLRoper/agent-worktree-gui/commit/935bfc42b6f14e1088c0a550a824bbfa88ff221b) · [compare v0.52.2...v0.53.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.52.2...v0.53.0)

### Added

- feat: give every assistant its own task queue ([`935bfc4`](https://github.com/JLRoper/agent-worktree-gui/commit/935bfc42b6f14e1088c0a550a824bbfa88ff221b))

## v0.52.2 — 2026-11-01 · 1 commit

[`e317798`](https://github.com/JLRoper/agent-worktree-gui/commit/e3177989e535130489a16a835a1ca75dae6f5be8) · [compare v0.52.1...v0.52.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.52.1...v0.52.2)

### Docs & tests

- docs: 0.52.2 - patch: the worktree owner by role label was already landed; record the re-check ([`e317798`](https://github.com/JLRoper/agent-worktree-gui/commit/e3177989e535130489a16a835a1ca75dae6f5be8))

## v0.52.1 — 2026-11-01 · 1 commit

[`3d17063`](https://github.com/JLRoper/agent-worktree-gui/commit/3d1706392b0407e732421b1aa4309a633bc3b256) · [compare v0.52.0...v0.52.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.52.0...v0.52.1)

### Docs & tests

- docs: 0.52.1 - patch: the assistant settings split was already landed; record the re-check ([`3d17063`](https://github.com/JLRoper/agent-worktree-gui/commit/3d1706392b0407e732421b1aa4309a633bc3b256))

## v0.52.0 — 2026-11-01 · 1 commit

[`635404b`](https://github.com/JLRoper/agent-worktree-gui/commit/635404b1dd215ff6b25b2f463d39275aaa411ec2) · [compare v0.51.4...v0.52.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.51.4...v0.52.0)

### Added

- feat: give every worktree an owning assistant, shown as a role label ([`635404b`](https://github.com/JLRoper/agent-worktree-gui/commit/635404b1dd215ff6b25b2f463d39275aaa411ec2))

## v0.51.4 — 2026-11-01 · 1 commit

[`fb9e6eb`](https://github.com/JLRoper/agent-worktree-gui/commit/fb9e6ebd2d4b8f3731ec2dde5113d9c4e636f768) · [compare v0.51.3...v0.51.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.51.3...v0.51.4)

### Docs & tests

- docs: 0.51.4 - patch: plan the split of public/app.js into modules, ranked by blast radius ([`fb9e6eb`](https://github.com/JLRoper/agent-worktree-gui/commit/fb9e6ebd2d4b8f3731ec2dde5113d9c4e636f768))

## v0.51.3 — 2026-11-01 · 1 commit

[`78d5cd7`](https://github.com/JLRoper/agent-worktree-gui/commit/78d5cd7d326f39456c84f4b263a03e44c5f35031) · [compare v0.51.2...v0.51.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.51.2...v0.51.3)

### Docs & tests

- test: measure a below-cap console height, and the real 30 s resync net ([`78d5cd7`](https://github.com/JLRoper/agent-worktree-gui/commit/78d5cd7d326f39456c84f4b263a03e44c5f35031))

## v0.51.2 — 2026-11-01 · 1 commit

[`66659c4`](https://github.com/JLRoper/agent-worktree-gui/commit/66659c4be6796f3c42dfc70ba644e1433b30dcde) · [compare v0.51.1...v0.51.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.51.1...v0.51.2)

### Docs & tests

- docs: 0.51.2 - patch: one console size for normal, reasoning and tool text was already landed; record the re-check ([`66659c4`](https://github.com/JLRoper/agent-worktree-gui/commit/66659c4be6796f3c42dfc70ba644e1433b30dcde))

## v0.51.1 — 2026-11-01 · 1 commit

[`14c27c3`](https://github.com/JLRoper/agent-worktree-gui/commit/14c27c38a00a3a32ca3aa32796c4184d4d7975d4) · [compare v0.51.0...v0.51.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.51.0...v0.51.1)

### Docs & tests

- docs: 0.51.1 - patch: the console-grab measurement was already landed; record the re-check ([`14c27c3`](https://github.com/JLRoper/agent-worktree-gui/commit/14c27c38a00a3a32ca3aa32796c4184d4d7975d4))

## v0.51.0 — 2026-11-01 · 1 commit

[`65f1e8e`](https://github.com/JLRoper/agent-worktree-gui/commit/65f1e8e050a242aeee7028c7b7faa0c8a8d0c8c4) · [compare v0.50.2...v0.51.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.50.2...v0.51.0)

### Added

- feat: split the assistant's settings into a Watchdog tab and per-assistant settings ([`65f1e8e`](https://github.com/JLRoper/agent-worktree-gui/commit/65f1e8e050a242aeee7028c7b7faa0c8a8d0c8c4))

## v0.50.2 — 2026-11-01 · 2 commits

[`2d80df0`](https://github.com/JLRoper/agent-worktree-gui/commit/2d80df080c79a53119cd8d86e345bcecf30ad3f1) · [compare v0.50.1...v0.50.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.50.1...v0.50.2)

### Docs & tests

- docs: correct the record's own read time to the clock it was measured on ([`cea6dfe`](https://github.com/JLRoper/agent-worktree-gui/commit/cea6dfe0cce77435b90b4f762b6f1a519986c54e))
- docs: 0.50.2 - patch: the Combined output default was already landed; record the re-check ([`2d80df0`](https://github.com/JLRoper/agent-worktree-gui/commit/2d80df080c79a53119cd8d86e345bcecf30ad3f1))

## v0.50.1 — 2026-11-01 · 1 commit

[`ae3d9c1`](https://github.com/JLRoper/agent-worktree-gui/commit/ae3d9c148f2c006e57465b184c1e7892f0ddba71) · [compare v0.50.0...v0.50.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.50.0...v0.50.1)

### Docs & tests

- docs: 0.50.1 - patch: per-assistant settings, role prompt and whitelists were already landed; record the check ([`ae3d9c1`](https://github.com/JLRoper/agent-worktree-gui/commit/ae3d9c148f2c006e57465b184c1e7892f0ddba71))

## v0.50.0 — 2026-11-01 · 1 commit

[`8237843`](https://github.com/JLRoper/agent-worktree-gui/commit/8237843e9fc8847c4fe44f3ff5561b9046173d1a) · [compare v0.49.3...v0.50.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.49.3...v0.50.0)

### Added

- feat: one console size drives normal, reasoning and tool text ([`8237843`](https://github.com/JLRoper/agent-worktree-gui/commit/8237843e9fc8847c4fe44f3ff5561b9046173d1a))

## v0.49.3 — 2026-11-01 · 3 commits

[`c063405`](https://github.com/JLRoper/agent-worktree-gui/commit/c063405f94820367cf4761d37f678ae6a367960f) · [compare v0.49.2...v0.49.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.49.2...v0.49.3)

### Docs & tests

- test: the height store keeps a dragged height above and below the cap, and forgets a turn that left ([`570c3de`](https://github.com/JLRoper/agent-worktree-gui/commit/570c3deaca52ec98bfc4dc85a50ab1a0568d95a7))
- test: gate a dragged console height through every rebuild trigger that used to lose it ([`de6c384`](https://github.com/JLRoper/agent-worktree-gui/commit/de6c3842bb0b44c6bf372351c594d96c0073e865))
- test: read the height a console grab records, and pin it per case ([`c063405`](https://github.com/JLRoper/agent-worktree-gui/commit/c063405f94820367cf4761d37f678ae6a367960f))

## v0.49.2 — 2026-11-01 · 3 commits

[`7d45176`](https://github.com/JLRoper/agent-worktree-gui/commit/7d451764f35e7b26881b08ce9d9920153c248a74) · [compare v0.49.1...v0.49.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.49.1...v0.49.2)

### Fixed

- fix: a console height the reader dragged survives the rebuild that replaces the box ([`7d45176`](https://github.com/JLRoper/agent-worktree-gui/commit/7d451764f35e7b26881b08ce9d9920153c248a74))

### Docs & tests

- test: pin the Combined output default at build, over both per-card answers, and through a save ([`3cb5d55`](https://github.com/JLRoper/agent-worktree-gui/commit/3cb5d55e0a43ae53cf4700d7be164169b507dba4))
- test: gate the Combined output default across two runs and two presses, in a real browser ([`29d5375`](https://github.com/JLRoper/agent-worktree-gui/commit/29d53758884595cbbc35c463a54de50a0c69c6d6))

## v0.49.1 — 2026-11-01 · 1 commit

[`e69b6be`](https://github.com/JLRoper/agent-worktree-gui/commit/e69b6be68876ab5dd6247d88df4290f07aa449ab) · [compare v0.49.0...v0.49.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.49.0...v0.49.1)

### Added

- feat: a Combined output default beside Show thinking, for the one-stream console ([`e69b6be`](https://github.com/JLRoper/agent-worktree-gui/commit/e69b6be68876ab5dd6247d88df4290f07aa449ab))

## v0.49.0 — 2026-11-01 · 2 commits

[`554d1cd`](https://github.com/JLRoper/agent-worktree-gui/commit/554d1cd6164e5a8f61a83ef78cf46500be9477de) · [compare v0.48.4...v0.49.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.48.4...v0.49.0)

### Added

- feat: one assistant's own settings, its own default role prompt and its two whitelists ([`473161a`](https://github.com/JLRoper/agent-worktree-gui/commit/473161ab13d5fb153d96690cda1444bc386aa392))

### Other

- chore: bump minor (0.49.0) for per-assistant settings, role prompts and whitelists ([`554d1cd`](https://github.com/JLRoper/agent-worktree-gui/commit/554d1cd6164e5a8f61a83ef78cf46500be9477de))

## v0.48.4 — 2026-11-01 · 1 commit

[`7e7879a`](https://github.com/JLRoper/agent-worktree-gui/commit/7e7879a8bb3c84b0bf8f61cebb1d985d5837bc13) · [compare v0.48.3...v0.48.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.48.3...v0.48.4)

### Docs & tests

- docs: 0.48.4 - patch: the three PRs were already landed; record the re-check, no product change ([`7e7879a`](https://github.com/JLRoper/agent-worktree-gui/commit/7e7879a8bb3c84b0bf8f61cebb1d985d5837bc13))

## v0.48.3 — 2026-11-01 · 2 commits

[`8e7c01e`](https://github.com/JLRoper/agent-worktree-gui/commit/8e7c01e9b6018aecf707029c189fcc2c9ba98392) · [compare v0.48.2...v0.48.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.48.2...v0.48.3)

### Docs & tests

- test: measure the console grab's corner tracking on following, parked and streaming consoles ([`b7d9ecb`](https://github.com/JLRoper/agent-worktree-gui/commit/b7d9ecb5ac62d16dad643d08cb3ed0a5b7e64da1))

### Other

- chore: 0.48.3 - patch: a measurement harness for the console grab, no product change ([`8e7c01e`](https://github.com/JLRoper/agent-worktree-gui/commit/8e7c01e9b6018aecf707029c189fcc2c9ba98392))

## v0.48.2 — 2026-11-01 · 8 commits

[`dbcc005`](https://github.com/JLRoper/agent-worktree-gui/commit/dbcc0058338e8f0502bdd346061f1b1bfd7cad63) · [compare v0.48.1...v0.48.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.48.1...v0.48.2)

### Performance

- perf: a project event that carries nothing new stops before the section rebuild ([`cde7b9e`](https://github.com/JLRoper/agent-worktree-gui/commit/cde7b9eddc205bf56dedb01773815af36a611d9c))
- perf: the ranking passes read the board's children, not every node under it ([`f2b3353`](https://github.com/JLRoper/agent-worktree-gui/commit/f2b33535c956bf6c49a2ad10cb70b9d65eb63750))
- perf: the queue clock, stale-detail sweep, question clocks and tool-store refresh read the node registry ([`8d50d1a`](https://github.com/JLRoper/agent-worktree-gui/commit/8d50d1a8d3bf8bf77c011add025dd70c100e77d1))

### Docs & tests

- test: the jitter gate judges the gap a frame paints, not the gap before the page's own stick ([`8c85fdc`](https://github.com/JLRoper/agent-worktree-gui/commit/8c85fdc0b9b4e58a54a05dfd8fa48d3f1f22f864))
- test: a repeated project event changes nothing, a changed one still repaints ([`0b0fe35`](https://github.com/JLRoper/agent-worktree-gui/commit/0b0fe35d689eb7b0c25c52f7051edf9eba274924))
- test: the ranking passes read children, and no longer search below the host ([`d26b90e`](https://github.com/JLRoper/agent-worktree-gui/commit/d26b90e020acdc5133eb79691b647cddd82727ea))
- test: the registry answers the walk for the four new kinds as well ([`6125cda`](https://github.com/JLRoper/agent-worktree-gui/commit/6125cda6acb127bd1aeb851a7e26312f70c31429))

### Other

- chore: 0.48.2 - patch: unchanged project events stop rebuilding sections, ranking reads children, and the jitter gate reads what is painted ([`dbcc005`](https://github.com/JLRoper/agent-worktree-gui/commit/dbcc0058338e8f0502bdd346061f1b1bfd7cad63))

## v0.48.1 — 2026-11-01 · 14 commits

[`f4ebe34`](https://github.com/JLRoper/agent-worktree-gui/commit/f4ebe34781dcfaa6266965a77f7af73b2d5cdb0b) · [compare v0.48.0...v0.48.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.48.0...v0.48.1)

### Fixed

- fix: a panel refuses to start on a port something already answers on, before it touches anything ([`4e008e5`](https://github.com/JLRoper/agent-worktree-gui/commit/4e008e59dcee97bbfff075ad8ee6012254142950))

### Performance

- perf: measure the chart's columns only when a worktree row changed, not on every console line ([`cf9db2d`](https://github.com/JLRoper/agent-worktree-gui/commit/cf9db2dbaadfc2235558f5f1ae0c37ee51788200))
- perf: paintSubagents finds the strips once per roster poll, not once or twice per job ([`45b82d7`](https://github.com/JLRoper/agent-worktree-gui/commit/45b82d7b5ae3c734a9ebd1fd098e4f2622e5bd75))
- perf: refreshChips and the age arrow keep their project's nodes, and skip an unchanged strip ([`e56e63b`](https://github.com/JLRoper/agent-worktree-gui/commit/e56e63b40d517e138adbfc3bde25e1d6ae78f5ee))
- perf: an agent event finds its row through the row map, and restarts the flash without a reflow ([`fdea93c`](https://github.com/JLRoper/agent-worktree-gui/commit/fdea93c7a9c8717a55c05e49368f68ff35c0518d))
- perf: a pulse dot scrolled out of view stops animating until it is back ([`c0fd917`](https://github.com/JLRoper/agent-worktree-gui/commit/c0fd917d8bc46e39605016e4ba6fa3a32fec6249))
- perf: the board's consoles are found from a registry of placed nodes, not a walk of the page ([`f7b695e`](https://github.com/JLRoper/agent-worktree-gui/commit/f7b695e8a50d6a9190396c631b6001c8bc3a8720))

### Docs & tests

- test: pin the console's resize handle to the pointer with a browser gate ([`cfcbec3`](https://github.com/JLRoper/agent-worktree-gui/commit/cfcbec3b3dbf96c4818f91ee5775e9de7aaea4c0))
- test: pin the rows-only column memo, and keep the column-fit gate's window measuring ([`0f8d5aa`](https://github.com/JLRoper/agent-worktree-gui/commit/0f8d5aa493e9126a3831b4036f76ec3cd47bcdc8))
- test: pin the board's per-event lookups to the nodes they already hold, and the off-screen dot ([`2fb71ce`](https://github.com/JLRoper/agent-worktree-gui/commit/2fb71ce3b8555d8fd9530d824180a291e2893004))
- test: one panel per port - the shadowing boot is refused, a restart waits for its predecessor ([`d22462e`](https://github.com/JLRoper/agent-worktree-gui/commit/d22462ef9b47224536c8cd7f1c74d9e7943bbe9b))
- test: six browser gates import freePort, the name panel-testkit exports, and start again ([`3eb89ac`](https://github.com/JLRoper/agent-worktree-gui/commit/3eb89acba4603d90c6daaf2fef789cba0d7457c4))
- test: the console registry answers what a walk of the page answers, in a real browser ([`0bd8f80`](https://github.com/JLRoper/agent-worktree-gui/commit/0bd8f805ff75d84c10adf91b8166b9b9646910c0))

### Other

- chore: 0.48.1 - patch: the board's main thread does about half the work for the same picture, and one panel per port ([`f4ebe34`](https://github.com/JLRoper/agent-worktree-gui/commit/f4ebe34781dcfaa6266965a77f7af73b2d5cdb0b))

## v0.48.0 — 2026-11-01 · 1 commit

[`9808fec`](https://github.com/JLRoper/agent-worktree-gui/commit/9808fec2e5c2ef4ae32ef3c047391576e4f854a0) · [compare v0.47.2...v0.48.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.47.2...v0.48.0)

### Fixed

- fix: keep the console's resize corner under the pointer that grabbed it ([`9808fec`](https://github.com/JLRoper/agent-worktree-gui/commit/9808fec2e5c2ef4ae32ef3c047391576e4f854a0))

## v0.47.2 — 2026-11-01 · 2 commits

[`4d7bcf3`](https://github.com/JLRoper/agent-worktree-gui/commit/4d7bcf37401d3355d9441bd6eb0df54ee96d7fe1) · [compare v0.47.1...v0.47.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.47.1...v0.47.2)

### Fixed

- fix: a paragraph the reader left mid-type is drawn whole when they come back ([`26565eb`](https://github.com/JLRoper/agent-worktree-gui/commit/26565eb3c6ea405e1db0002199baffab6e8bc638))

### Other

- chore: bump patch (0.47.2) for the console's missing text ([`4d7bcf3`](https://github.com/JLRoper/agent-worktree-gui/commit/4d7bcf37401d3355d9441bd6eb0df54ee96d7fe1))

## v0.47.1 — 2026-11-01 · 4 commits

[`56aa66d`](https://github.com/JLRoper/agent-worktree-gui/commit/56aa66d194d38274cf4be56060ddd83196263874) · [compare v0.47.0...v0.47.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.47.0...v0.47.1)

### Fixed

- fix: the PR cell says `none` — the branch column already answers "gone" ([`ac77d5c`](https://github.com/JLRoper/agent-worktree-gui/commit/ac77d5c54e6055080e7bd739da5a07f3db2bff22))

### Docs & tests

- test: pin the PR cell's one word, in the page and on the rendered row ([`f9ffb41`](https://github.com/JLRoper/agent-worktree-gui/commit/f9ffb4187c97bba1f95c604b54c745c08ce5cce9))
- docs: the PR column's `none` is the whole answer ([`f7582ad`](https://github.com/JLRoper/agent-worktree-gui/commit/f7582adceba6f83c4534dd5760bb7aef6863019d))

### Other

- chore: bump patch (0.47.1) for the PR cell's one word ([`56aa66d`](https://github.com/JLRoper/agent-worktree-gui/commit/56aa66d194d38274cf4be56060ddd83196263874))

## v0.47.0 — 2026-11-01 · 6 commits

[`e237d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/e237d6e8c739c6637359fca828ce82fd18f2fa24) · [compare v0.46.8...v0.47.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.8...v0.47.0)

### Added

- feat: a browser gate for the chart's column measurement moving the consoles ([`28559f3`](https://github.com/JLRoper/agent-worktree-gui/commit/28559f34851f2eb5dd2a0152aa81274bc909dbdf))

### Fixed

- fix: measure the chart's columns on a copy, never the live table that holds the consoles ([`0a96e3b`](https://github.com/JLRoper/agent-worktree-gui/commit/0a96e3b6839d977b856a13acdcb4dc877550724f))
- fix: a scroll write that moved nothing leaves no claim on the reader's next scroll ([`3b4bbcd`](https://github.com/JLRoper/agent-worktree-gui/commit/3b4bbcde96550d5d6212fef616def8cf74ceb74f))

### Docs & tests

- test: pin the column measurement and the scroll flag without a browser ([`6b2175f`](https://github.com/JLRoper/agent-worktree-gui/commit/6b2175fe06739380fb9f9955b9699e9df21c7040))
- docs: why the console bounced and lost the reader's place, with the fix (html) ([`93db104`](https://github.com/JLRoper/agent-worktree-gui/commit/93db1044bd4858428f07a6fa80b6c7f783f142fd))

### Other

- chore: bump minor (0.47.0) for the new console column-fit gate ([`e237d6e`](https://github.com/JLRoper/agent-worktree-gui/commit/e237d6e8c739c6637359fca828ce82fd18f2fa24))

## v0.46.8 — 2026-11-01 · 1 commit

[`c4a0093`](https://github.com/JLRoper/agent-worktree-gui/commit/c4a009358959d96b2f5e09be546d79f2016a387e) · [compare v0.46.7...v0.46.8](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.7...v0.46.8)

### Docs & tests

- docs: three open docs/harness PRs landed in order, 0.46.5 -> 0.46.7 (0.46.8) ([`c4a0093`](https://github.com/JLRoper/agent-worktree-gui/commit/c4a009358959d96b2f5e09be546d79f2016a387e))

## v0.46.7 — 2026-11-01 · 1 commit

[`b1c5bd2`](https://github.com/JLRoper/agent-worktree-gui/commit/b1c5bd294a6a804a540722ae31dd345d76805175) · [compare v0.46.6...v0.46.7](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.6...v0.46.7)

### Docs & tests

- docs: a read-only 60 s window on b499c61 — no arrival at 0, a park lost to the tail ([`b1c5bd2`](https://github.com/JLRoper/agent-worktree-gui/commit/b1c5bd294a6a804a540722ae31dd345d76805175))

## v0.46.6 — 2026-11-01 · 1 commit

[`4ea03f7`](https://github.com/JLRoper/agent-worktree-gui/commit/4ea03f7d617b40ffb72576169b0ff576c6f6e399) · [compare v0.46.5...v0.46.6](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.5...v0.46.6)

### Other

- Report the console frames that paint at 0, with the rebuild in front of each ([`4ea03f7`](https://github.com/JLRoper/agent-worktree-gui/commit/4ea03f7d617b40ffb72576169b0ff576c6f6e399))

## v0.46.5 — 2026-11-01 · 1 commit

[`788a7a8`](https://github.com/JLRoper/agent-worktree-gui/commit/788a7a8f72cd40c7849334e5a881b3cbc41a7e9f) · [compare v0.46.4...v0.46.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.4...v0.46.5)

### Docs & tests

- test: close the typed window at --seconds, and record what the gesture did ([`788a7a8`](https://github.com/JLRoper/agent-worktree-gui/commit/788a7a8f72cd40c7849334e5a881b3cbc41a7e9f))

## v0.46.4 — 2026-11-01 · 2 commits

[`21aa536`](https://github.com/JLRoper/agent-worktree-gui/commit/21aa5361e343bdf94e17e5816624b373ec4d55ea) · [compare v0.46.3...v0.46.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.3...v0.46.4)

### Docs & tests

- test: pin --jobs with two harnesses that must meet each other ([`dac78f1`](https://github.com/JLRoper/agent-worktree-gui/commit/dac78f14cd60ec8f077f5026e477bbe2948c8db8))
- docs: the canonical Runs API needs a cwd-binding gateway, not the legacy knobs patch (0.46.4) ([`21aa536`](https://github.com/JLRoper/agent-worktree-gui/commit/21aa5361e343bdf94e17e5816624b373ec4d55ea))

## v0.46.3 — 2026-11-01 · 1 commit

[`5293760`](https://github.com/JLRoper/agent-worktree-gui/commit/52937608ca29190077bb2831d2057babb3d530a7) · [compare v0.46.2...v0.46.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.2...v0.46.3)

### Docs & tests

- test: run verification harnesses in parallel with --jobs ([`5293760`](https://github.com/JLRoper/agent-worktree-gui/commit/52937608ca29190077bb2831d2057babb3d530a7))

## v0.46.2 — 2026-11-01 · 1 commit

[`a0b0026`](https://github.com/JLRoper/agent-worktree-gui/commit/a0b0026e90966f2376473061ce2392a2616d56ef) · [compare v0.46.1...v0.46.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.1...v0.46.2)

### Other

- console: an unread tool store is not an empty one ([`a0b0026`](https://github.com/JLRoper/agent-worktree-gui/commit/a0b0026e90966f2376473061ce2392a2616d56ef))

## v0.46.1 — 2026-11-01 · 5 commits

[`b499c61`](https://github.com/JLRoper/agent-worktree-gui/commit/b499c61a598f9baaa9a32d3ce0c043ae8ea8f458) · [compare v0.46.0...v0.46.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.46.0...v0.46.1)

### Added

- feat: the Charter tab is the Role tab, editable per assistant ([`2f16c2b`](https://github.com/JLRoper/agent-worktree-gui/commit/2f16c2b376805f8cf85cc685c1d003fe1f20f4e4))
- feat: every assistant thread is a conversation, not a worker ([`31fb558`](https://github.com/JLRoper/agent-worktree-gui/commit/31fb5583ca8be39c322b903efe358593dbdbaa33))

### Docs & tests

- test: drive the Role tab, Assistant #2 and #2's own copy ([`5d29a95`](https://github.com/JLRoper/agent-worktree-gui/commit/5d29a950850d3787bb90a52922fc09cffb0ca244))

### Other

- tools: pin the console-write harness to a named port, and count arrivals at 0 ([`324f8e2`](https://github.com/JLRoper/agent-worktree-gui/commit/324f8e2072abde37a6befd46d46c883080976d98))
- console: follow the newest line, or the reader — never a 40 px band between them ([`b499c61`](https://github.com/JLRoper/agent-worktree-gui/commit/b499c61a598f9baaa9a32d3ce0c043ae8ea8f458))

## v0.46.0 — 2026-11-01 · 6 commits

[`0581afd`](https://github.com/JLRoper/agent-worktree-gui/commit/0581afdd5dfe2f093f1bf01095f55da19d9cc30b) · [compare v0.45.0...v0.46.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.45.0...v0.46.0)

### Added

- feat: a role is a named charter, and each assistant runs its own copy ([`d6595be`](https://github.com/JLRoper/agent-worktree-gui/commit/d6595be093a5d0a6081af7b9d2fa057ba96c8a7a))
- feat: routes for a role, its charter, and a new assistant made from one ([`f746762`](https://github.com/JLRoper/agent-worktree-gui/commit/f746762ae271cbb672a9cdd208caeac50a0a08cd))
- feat: each assistant runs its own role, charter, rules and thread ([`0581afd`](https://github.com/JLRoper/agent-worktree-gui/commit/0581afdd5dfe2f093f1bf01095f55da19d9cc30b))

### Other

- Pin a built console's place, and the order placeRow gives up its detail ([`d434db7`](https://github.com/JLRoper/agent-worktree-gui/commit/d434db7c326ea165a63ede8d0abef20053ee58ea))
- Give the frame sampler a rebuild layout that builds a card ([`89816a9`](https://github.com/JLRoper/agent-worktree-gui/commit/89816a9e3821bfde2cdd17ffbbbc1fa79bc8c187))
- Record what a console a rebuild builds opens on ([`493cc37`](https://github.com/JLRoper/agent-worktree-gui/commit/493cc371aa6cecbeb8e6edbd2d3182fdbee4b00c))

## v0.45.0 — 2026-11-01 · 2 commits

[`29d2a0b`](https://github.com/JLRoper/agent-worktree-gui/commit/29d2a0b874b820cad0bae95a71f3e6d4a15ac44e) · [compare v0.44.1...v0.45.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.44.1...v0.45.0)

### Other

- Keep a console the reader was handed over out of the pacer's stick ([`93a7357`](https://github.com/JLRoper/agent-worktree-gui/commit/93a7357610bcb75b92f30da90b7a4d2c30b706ef))
- Place a console a rebuild builds before the frame that paints it ([`29d2a0b`](https://github.com/JLRoper/agent-worktree-gui/commit/29d2a0b874b820cad0bae95a71f3e6d4a15ac44e))

## v0.44.1 — 2026-11-01 · 7 commits

[`68d96e6`](https://github.com/JLRoper/agent-worktree-gui/commit/68d96e6d248b0a9a473b39634ba2d984f59acd53) · [compare v0.44.0...v0.44.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.44.0...v0.44.1)

### Other

- Stop rewriting a console row the panel has already drawn ([`74226c5`](https://github.com/JLRoper/agent-worktree-gui/commit/74226c51157f7258568ad4a1a64dc264471f488f))
- Reveal a growing console row by growing its text node ([`83aef7a`](https://github.com/JLRoper/agent-worktree-gui/commit/83aef7ab508bdccbcda36128d7bc0fcf6c5e66b1))
- Pin the console row's tail append against a small DOM model ([`8e76a0a`](https://github.com/JLRoper/agent-worktree-gui/commit/8e76a0ad14b02d1721b905556f4866c85b102618))
- Type a skill result's head, not all forty of its rows ([`d98f392`](https://github.com/JLRoper/agent-worktree-gui/commit/d98f392bf57d75a191346b816c055b405ab76365))
- Pin the rule that bounds a paced skill result to its head ([`0d3590b`](https://github.com/JLRoper/agent-worktree-gui/commit/0d3590be91c14cbddbf0e4594be9a94647589412))
- Address a console row through its own job, and keep a row's detail it already draws ([`89d896c`](https://github.com/JLRoper/agent-worktree-gui/commit/89d896c2b60c2e4558afac05a17f79fd3441c0b5))
- chore: 0.44.1 — a patch over main's 0.44.0 ([`68d96e6`](https://github.com/JLRoper/agent-worktree-gui/commit/68d96e6d248b0a9a473b39634ba2d984f59acd53))

## v0.44.0 — 2026-11-01 · 3 commits

[`768c5cc`](https://github.com/JLRoper/agent-worktree-gui/commit/768c5cc93a1b0ab009f4923d3db2f1ec194afabb) · [compare v0.43.0...v0.44.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.43.0...v0.44.0)

### Docs & tests

- test: pin the assistant's two rows, and the sub-tab that survives a reload ([`feefeeb`](https://github.com/JLRoper/agent-worktree-gui/commit/feefeebcd4bd5363cc47e19c53b6f0e4c1ab7ef8))

### Other

- tools: measure a console for drift after the wheel stops (#159) ([`e8576e8`](https://github.com/JLRoper/agent-worktree-gui/commit/e8576e8209fda9c6bd1f8cdc8e03f8e3b5847476))
- tools: soak a board at a day's event volume and count what grows ([`768c5cc`](https://github.com/JLRoper/agent-worktree-gui/commit/768c5cc93a1b0ab009f4923d3db2f1ec194afabb))

## v0.43.0 — 2026-11-01 · 1 commit

[`6d1c9c0`](https://github.com/JLRoper/agent-worktree-gui/commit/6d1c9c02734a9568a948299eb43fe8c4fa77e646) · [compare v0.42.0...v0.43.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.42.0...v0.43.0)

### Added

- feat: the assistant float's two rows, and one {assistant, subTab} record (0.43.0) ([`6d1c9c0`](https://github.com/JLRoper/agent-worktree-gui/commit/6d1c9c02734a9568a948299eb43fe8c4fa77e646))

## v0.42.0 — 2026-11-01 · 2 commits

[`6dcf1ba`](https://github.com/JLRoper/agent-worktree-gui/commit/6dcf1baebdddbadb78ee9960334da721c42cc89b) · [compare v0.41.1...v0.42.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.41.1...v0.42.0)

### Added

- feat: a fold the reader opens holds the console still, behind a switch that ships off (0.42.0) ([`6dcf1ba`](https://github.com/JLRoper/agent-worktree-gui/commit/6dcf1baebdddbadb78ee9960334da721c42cc89b))

### Docs & tests

- test: pin the per-card input guard with a wheel over another card ([`6714a3d`](https://github.com/JLRoper/agent-worktree-gui/commit/6714a3d0cfb3e3199f49515e12fb8fecec1e47ee))

## v0.41.1 — 2026-11-01 · 1 commit

[`d0f83e5`](https://github.com/JLRoper/agent-worktree-gui/commit/d0f83e585ae01e1881b0f77b80c5b2c68545d2c3) · [compare v0.41.0...v0.41.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.41.0...v0.41.1)

### Fixed

- fix: keep a pinned console pinned when another card is scrolled ([`d0f83e5`](https://github.com/JLRoper/agent-worktree-gui/commit/d0f83e585ae01e1881b0f77b80c5b2c68545d2c3))

## v0.41.0 — 2026-10-31 · 1 commit

[`0e391af`](https://github.com/JLRoper/agent-worktree-gui/commit/0e391af5acb3567cccff783f21c885cabcf82fce) · [compare v0.40.1...v0.41.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.40.1...v0.41.0)

### Added

- feat: wake the assistant when a run's card is EXITED (0.41.0) ([`0e391af`](https://github.com/JLRoper/agent-worktree-gui/commit/0e391af5acb3567cccff783f21c885cabcf82fce))

## v0.40.1 — 2026-10-31 · 1 commit

[`f4098b0`](https://github.com/JLRoper/agent-worktree-gui/commit/f4098b0934a5906c39b3ce3deaeb894e7a2cc0c1) · [compare v0.40.0...v0.40.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.40.0...v0.40.1)

### Added

- feat: measure the combined console's output routing with four agents (0.38.1) (#154) ([`f4098b0`](https://github.com/JLRoper/agent-worktree-gui/commit/f4098b0934a5906c39b3ce3deaeb894e7a2cc0c1))

## v0.40.0 — 2026-10-31 · 1 commit

[`df0048a`](https://github.com/JLRoper/agent-worktree-gui/commit/df0048a97b841d8eff12a93dedd9ea9c9b6851ae) · [compare v0.39.1...v0.40.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.39.1...v0.40.0)

### Added

- feat: measure a pinned console and a card parked 80 px up, with four agents writing (0.40.0) ([`df0048a`](https://github.com/JLRoper/agent-worktree-gui/commit/df0048a97b841d8eff12a93dedd9ea9c9b6851ae))

## v0.39.1 — 2026-10-31 · 3 commits

[`4194b3f`](https://github.com/JLRoper/agent-worktree-gui/commit/4194b3f851fd166c3b51952c49cc9d609c9ca699) · [compare v0.39.0...v0.39.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.39.0...v0.39.1)

### Docs & tests

- test: pin the one-line shape, its Settings row, and the card's signature ([`456865d`](https://github.com/JLRoper/agent-worktree-gui/commit/456865dc2f80612347f10f73a8afc2f380012384))
- test: prove the one-line shape in a browser, both ways, on one card ([`7f24cc9`](https://github.com/JLRoper/agent-worktree-gui/commit/7f24cc92be1ce1782f46c7c8c4aab0adcf8ffc44))
- test: count cross-card console moves with three cards streaming ([`4194b3f`](https://github.com/JLRoper/agent-worktree-gui/commit/4194b3f851fd166c3b51952c49cc9d609c9ca699))

## v0.39.0 — 2026-10-31 · 1 commit

[`9689b51`](https://github.com/JLRoper/agent-worktree-gui/commit/9689b51e55d17e1bab6be1c50fccd157805eff39) · [compare v0.38.1...v0.39.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.38.1...v0.39.0)

### Added

- feat: draw a tool call as ONE expandable line, behind a Settings switch (0.39.0) ([`9689b51`](https://github.com/JLRoper/agent-worktree-gui/commit/9689b51e55d17e1bab6be1c50fccd157805eff39))

## v0.38.1 — 2026-10-31 · 2 commits

[`81fd805`](https://github.com/JLRoper/agent-worktree-gui/commit/81fd8053f79110f95eb570f6507457b6c13b83ae) · [compare v0.38.0...v0.38.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.38.0...v0.38.1)

### Other

- Make three browser gates repaint the card they test before measuring it ([`8c2ab29`](https://github.com/JLRoper/agent-worktree-gui/commit/8c2ab296310dd331df8d772f883b5dc4fb821dbc))
- Land the flicker's approval on a parked console, and let a gate start with no tty ([`81fd805`](https://github.com/JLRoper/agent-worktree-gui/commit/81fd8053f79110f95eb570f6507457b6c13b83ae))

## v0.38.0 — 2026-10-31 · 1 commit

[`2442247`](https://github.com/JLRoper/agent-worktree-gui/commit/244224713da4413b7340e3e68ba8ce8df4cce2a1) · [compare v0.37.1...v0.38.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.37.1...v0.38.0)

### Added

- feat: draw a run of tool calls as one group of rows, ruled top and bottom (0.38.0) ([`2442247`](https://github.com/JLRoper/agent-worktree-gui/commit/244224713da4413b7340e3e68ba8ce8df4cce2a1))

## v0.37.1 — 2026-10-31 · 1 commit

[`d48e230`](https://github.com/JLRoper/agent-worktree-gui/commit/d48e23076c3c2959f6d424c83739ad653e2070a2) · [compare v0.37.0...v0.37.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.37.0...v0.37.1)

### Docs & tests

- test: the combined console's first line, counted as writes and frames ([`d48e230`](https://github.com/JLRoper/agent-worktree-gui/commit/d48e23076c3c2959f6d424c83739ad653e2070a2))

## v0.37.0 — 2026-10-31 · 1 commit

[`84ca277`](https://github.com/JLRoper/agent-worktree-gui/commit/84ca277c051ca78acb2082d30554cb2a6a32a843) · [compare v0.36.1...v0.37.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.36.1...v0.37.0)

### Other

- Make the Settings row say it refreshes the model list too, and date both halves ([`84ca277`](https://github.com/JLRoper/agent-worktree-gui/commit/84ca277c051ca78acb2082d30554cb2a6a32a843))

## v0.36.1 — 2026-10-31 · 1 commit

[`7090c01`](https://github.com/JLRoper/agent-worktree-gui/commit/7090c01c405fd6f9456cb323d396a3bf2d3e68d3) · [compare v0.36.0...v0.36.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.36.0...v0.36.1)

### Other

- Stop the guard's shim from dying with the worktree that installed it ([`7090c01`](https://github.com/JLRoper/agent-worktree-gui/commit/7090c01c405fd6f9456cb323d396a3bf2d3e68d3))

## v0.36.0 — 2026-10-31 · 1 commit

[`d1aa72a`](https://github.com/JLRoper/agent-worktree-gui/commit/d1aa72a21f7c32d817ec5b772ef2fcf8ff82997f) · [compare v0.35.2...v0.36.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.35.2...v0.36.0)

### Fixed

- fix: name a tree only when its run has settled, and never after a title that promises work (0.36.0) ([`d1aa72a`](https://github.com/JLRoper/agent-worktree-gui/commit/d1aa72a21f7c32d817ec5b772ef2fcf8ff82997f))

## v0.35.2 — 2026-10-31 · 1 commit

[`81943df`](https://github.com/JLRoper/agent-worktree-gui/commit/81943dff0b1cfd8b83a3274d2f2e0c1abce173fc) · [compare v0.35.1...v0.35.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.35.1...v0.35.2)

### Docs & tests

- docs: the card's cwd is a request, and it now says so ([`81943df`](https://github.com/JLRoper/agent-worktree-gui/commit/81943dff0b1cfd8b83a3274d2f2e0c1abce173fc))

## v0.35.1 — 2026-10-31 · 1 commit

[`dfdf055`](https://github.com/JLRoper/agent-worktree-gui/commit/dfdf0550722dd9262bccde3ccab2acef39db1c5b) · [compare v0.35.0...v0.35.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.35.0...v0.35.1)

### Fixed

- fix: a TODO line's id is the leading integer, so a trailing reason no longer refuses the line ([`dfdf055`](https://github.com/JLRoper/agent-worktree-gui/commit/dfdf0550722dd9262bccde3ccab2acef39db1c5b))

## v0.35.0 — 2026-10-31 · 1 commit

[`ac2ea8a`](https://github.com/JLRoper/agent-worktree-gui/commit/ac2ea8a9e53a95b0dc37d72a633b9f6a19e7695d) · [compare v0.34.4...v0.35.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.34.4...v0.35.0)

### Added

- feat: set every piece of the 🌊 stream apart with the reasoning block's blank line ([`ac2ea8a`](https://github.com/JLRoper/agent-worktree-gui/commit/ac2ea8a9e53a95b0dc37d72a633b9f6a19e7695d))

## v0.34.4 — 2026-10-31 · 1 commit

[`f98a82b`](https://github.com/JLRoper/agent-worktree-gui/commit/f98a82b0527d488b7cdcac3b255379df287b2a57) · [compare v0.34.3...v0.34.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.34.3...v0.34.4)

### Docs & tests

- docs: the expanded console's size is a DOM attribute, and every rebuild drops it ([`f98a82b`](https://github.com/JLRoper/agent-worktree-gui/commit/f98a82b0527d488b7cdcac3b255379df287b2a57))

## v0.34.3 — 2026-10-31 · 1 commit

[`f56691a`](https://github.com/JLRoper/agent-worktree-gui/commit/f56691ad96a33ee5a0c62610cdad42339bce23f1) · [compare v0.34.2...v0.34.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.34.2...v0.34.3)

### Docs & tests

- docs: the stream console's relative write cannot touch a pinned console - measured ([`f56691a`](https://github.com/JLRoper/agent-worktree-gui/commit/f56691ad96a33ee5a0c62610cdad42339bce23f1))

## v0.34.2 — 2026-10-31 · 2 commits

[`a53aaba`](https://github.com/JLRoper/agent-worktree-gui/commit/a53aabad71632b8d6a554740bf906827a4ae2f3d) · [compare v0.34.1...v0.34.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.34.1...v0.34.2)

### Fixed

- fix: a re-install puts the version gate back into an existing worktree ([`a53aaba`](https://github.com/JLRoper/agent-worktree-gui/commit/a53aabad71632b8d6a554740bf906827a4ae2f3d))

### Docs & tests

- docs: console popping in slot B — the main console hops, the reasoning box holds ([`9628503`](https://github.com/JLRoper/agent-worktree-gui/commit/9628503ee8335a4a9f608e3ce2ab3cb0b97b9893))

## v0.34.1 — 2026-10-31 · 9 commits

[`31bda32`](https://github.com/JLRoper/agent-worktree-gui/commit/31bda32927d59bb0567a27d4ce235e1f2587128e) · [compare v0.34.0...v0.34.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.34.0...v0.34.1)

### Fixed

- fix: re-ordering a row's cards no longer resets their consoles ([`6ca7964`](https://github.com/JLRoper/agent-worktree-gui/commit/6ca79644b7cfe3d59ad1b0bcd546f305d7738b1d))
- fix: a subagent strip repaints for its own children, not the whole board ([`fdbec2f`](https://github.com/JLRoper/agent-worktree-gui/commit/fdbec2f40eb786968473cd0a1f11f58dae59f12f))
- fix: the push guard chains the repository's version gate ([`31bda32`](https://github.com/JLRoper/agent-worktree-gui/commit/31bda32927d59bb0567a27d4ce235e1f2587128e))

### Docs & tests

- test: a fifth layout for the gate - two cards of one row swapping places ([`34cfbce`](https://github.com/JLRoper/agent-worktree-gui/commit/34cfbcefad44cf03d2ff74b3c31803812ed9ca75))
- docs: measure the console lag - the live board reproduces it, no sandbox does ([`5208297`](https://github.com/JLRoper/agent-worktree-gui/commit/52082977e6f8c959399069d3acf2d8ac39ed70a2))
- test: a sixth gate layout for two sessions with open subagent consoles ([`298e75b`](https://github.com/JLRoper/agent-worktree-gui/commit/298e75bd7befef7db42e29ac9d41b176c024e9ed))
- docs: record the console's pops as writes, and rank the callers ([`0860d60`](https://github.com/JLRoper/agent-worktree-gui/commit/0860d60763bcc69c369e9846244dbfd7b7855cc1))
- docs: the console pops under one agent at 13 a minute, and its tail never holds a minute ([`9f0007f`](https://github.com/JLRoper/agent-worktree-gui/commit/9f0007f5c92fc49aa3f51387cd061479af60a1f5))

### Other

- measure: slot A of the console-popping campaign — the output console sags one frame, the reasoning box never does ([`0c1a73e`](https://github.com/JLRoper/agent-worktree-gui/commit/0c1a73eab01ef0b179b521c10e20baaeee45314f))

## v0.34.0 — 2026-10-31 · 2 commits

[`4ad107f`](https://github.com/JLRoper/agent-worktree-gui/commit/4ad107f2c0701623c6cf497676c1efc9815f2268) · [compare v0.33.2...v0.34.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.33.2...v0.34.0)

### Docs & tests

- test: gate console independence in four board layouts ([`ac1e119`](https://github.com/JLRoper/agent-worktree-gui/commit/ac1e1196500b097d596baeb5d3e67afa519a8e62))

### Other

- chore: 0.34.0 - a console-independence gate in four layouts is a new check (minor) ([`4ad107f`](https://github.com/JLRoper/agent-worktree-gui/commit/4ad107f2c0701623c6cf497676c1efc9815f2268))

## v0.33.2 — 2026-10-31 · 2 commits

[`bb838f0`](https://github.com/JLRoper/agent-worktree-gui/commit/bb838f0405a3d0d6e9cabfbf969d3b325c76f6b5) · [compare v0.33.1...v0.33.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.33.1...v0.33.2)

### Docs & tests

- docs: map the architecture and the design elements behind it ([`bb838f0`](https://github.com/JLRoper/agent-worktree-gui/commit/bb838f0405a3d0d6e9cabfbf969d3b325c76f6b5))

### Other

- Speed up test suite and consolidate Playwright/panel test harness helpers ([`e0c1854`](https://github.com/JLRoper/agent-worktree-gui/commit/e0c1854dc4641db53719b19ce53a44e81cff091c))

## v0.33.1 — 2026-10-31 · 6 commits

[`918b44c`](https://github.com/JLRoper/agent-worktree-gui/commit/918b44c69de554d509f325778a5cecb96766d8b4) · [compare v0.33.0...v0.33.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.33.0...v0.33.1)

### Added

- feat: Thinking text, Skill output and Console text are three settings, and a tool's output waits for the thought before it (#126) ([`7cda0b3`](https://github.com/JLRoper/agent-worktree-gui/commit/7cda0b3934f1cdb856f589fa66210d54c008af0f))

### Fixed

- fix: a settle's wake is exempt from the hourly budget (#128) ([`37b9181`](https://github.com/JLRoper/agent-worktree-gui/commit/37b91814324e2abff9d22d9a599fcb29733328a3))
- fix: a console is not reset by a re-rank that is not about it (0.33.1) ([`8f2a24d`](https://github.com/JLRoper/agent-worktree-gui/commit/8f2a24dbadecde8f1bf2d049ea186769fc477c74))

### Docs & tests

- test: pin the completion arm of the settle's budget exemption (#129) ([`e965d65`](https://github.com/JLRoper/agent-worktree-gui/commit/e965d65e015cce52b148280b9c060c61b0b61e0c))
- docs: record the console scroll hop's fix, and make the harness gate on it ([`918b44c`](https://github.com/JLRoper/agent-worktree-gui/commit/918b44c69de554d509f325778a5cecb96766d8b4))

### Other

- Add a settings toggle for auto-worktree cleanup, and a release sweep that respects it (#127) ([`a2d41c1`](https://github.com/JLRoper/agent-worktree-gui/commit/a2d41c119d279995bdf492a4c1a79c67fe8df6a4))

## v0.33.0 — 2026-10-30 · 1 commit

[`e5722e6`](https://github.com/JLRoper/agent-worktree-gui/commit/e5722e6f91c03a33fd1a108a320c98aa2420f920) · [compare v0.32.7...v0.33.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.7...v0.33.0)

### Other

- Each wake threshold folds under the rule that reads it (0.33.0) (#124) ([`e5722e6`](https://github.com/JLRoper/agent-worktree-gui/commit/e5722e6f91c03a33fd1a108a320c98aa2420f920))

## v0.32.7 — 2026-10-30 · 2 commits

[`1b79deb`](https://github.com/JLRoper/agent-worktree-gui/commit/1b79deba8c2531142df67e8f142449e6b43040a0) · [compare v0.32.6...v0.32.7](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.6...v0.32.7)

### Docs & tests

- docs: name the console scroll hop's trigger — reorderProjects re-appending every section on the reorder clock (#125) ([`b1613a6`](https://github.com/JLRoper/agent-worktree-gui/commit/b1613a6013f48dc8e8ce21c58bd7c005c827956e))
- docs: rank every shared write that can reset all consoles at once (#123) ([`1b79deb`](https://github.com/JLRoper/agent-worktree-gui/commit/1b79deba8c2531142df67e8f142449e6b43040a0))

## v0.32.6 — 2026-10-30 · 4 commits

[`e1bdb0e`](https://github.com/JLRoper/agent-worktree-gui/commit/e1bdb0e32f2401336b184023c9c3e09c76bcba24) · [compare v0.32.5...v0.32.6](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.5...v0.32.6)

### Fixed

- fix: patch the thinking block, and make a jobline count as liveness (0.32.6) (#122) ([`e1bdb0e`](https://github.com/JLRoper/agent-worktree-gui/commit/e1bdb0e32f2401336b184023c9c3e09c76bcba24))

### Docs & tests

- docs: three architectural reviews (organization, efficiency, functional) (#119) ([`8dbef46`](https://github.com/JLRoper/agent-worktree-gui/commit/8dbef46431295a271531822397990052db3d3873))
- docs: reconcile the three jitter investigations, and one test that measures them (#120) ([`a7cb1cc`](https://github.com/JLRoper/agent-worktree-gui/commit/a7cb1cc57de43b0b3a6db1e3941e222450412267))
- docs: land the three jitter source reports #120 cited but never shipped (#121) ([`74edf80`](https://github.com/JLRoper/agent-worktree-gui/commit/74edf809deb73e2fde5b58a958216dbc761a8e06))

## v0.32.5 — 2026-10-30 · 2 commits

[`6ccf004`](https://github.com/JLRoper/agent-worktree-gui/commit/6ccf004aaf2cf4f3ebd33ac8712c4857826e47e1) · [compare v0.32.4...v0.32.5](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.4...v0.32.5)

### Other

- Previous turn on send is a three-way setting, not one fold (#114) ([`b64642d`](https://github.com/JLRoper/agent-worktree-gui/commit/b64642d7c3f6396923707f2121ee51b4e95bdf7d))
- Every settings group starts folded, and the panel gains a search box (0.32.5) (#118) ([`6ccf004`](https://github.com/JLRoper/agent-worktree-gui/commit/6ccf004aaf2cf4f3ebd33ac8712c4857826e47e1))

## v0.32.4 — 2026-10-30 · 1 commit

[`5528137`](https://github.com/JLRoper/agent-worktree-gui/commit/5528137f3bbdc2dcdf03dc60cc19a095758d2f35) · [compare v0.32.3...v0.32.4](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.3...v0.32.4)

### Fixed

- fix: keep the assistant float's corner under the cursor at any page zoom (#113) ([`5528137`](https://github.com/JLRoper/agent-worktree-gui/commit/5528137f3bbdc2dcdf03dc60cc19a095758d2f35))

## v0.32.3 — 2026-10-30 · 1 commit

[`60e3c5a`](https://github.com/JLRoper/agent-worktree-gui/commit/60e3c5aced3170be77eea0c95ae946c9f0ae8e09) · [compare v0.32.2...v0.32.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.2...v0.32.3)

### Other

- Stop a plain click on a resize grab from counting as a drag (#112) ([`60e3c5a`](https://github.com/JLRoper/agent-worktree-gui/commit/60e3c5aced3170be77eea0c95ae946c9f0ae8e09))

## v0.32.2 — 2026-10-30 · 1 commit

[`6b8724a`](https://github.com/JLRoper/agent-worktree-gui/commit/6b8724a530392d77be2e69f54ee9b282a3b39733) · [compare v0.32.1...v0.32.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.1...v0.32.2)

### Fixed

- fix: hold the reading line in the frame that moved it (#111) ([`6b8724a`](https://github.com/JLRoper/agent-worktree-gui/commit/6b8724a530392d77be2e69f54ee9b282a3b39733))

## v0.32.1 — 2026-10-30 · 1 commit

[`1cd8616`](https://github.com/JLRoper/agent-worktree-gui/commit/1cd8616a07b9a8011983abd66f6dc37ce49da6a9) · [compare v0.32.0...v0.32.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.32.0...v0.32.1)

### Fixed

- fix: a live call joins the burst the next repaint cuts it into ([`1cd8616`](https://github.com/JLRoper/agent-worktree-gui/commit/1cd8616a07b9a8011983abd66f6dc37ce49da6a9))

## v0.32.0 — 2026-10-30 · 3 commits

[`999706a`](https://github.com/JLRoper/agent-worktree-gui/commit/999706a223a2e41e8b75444d0f6433f600cd7e01) · [compare v0.31.0...v0.32.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.31.0...v0.32.0)

### Added

- feat: wake the assistant when a worker's run settles, done or failed ([`120a03f`](https://github.com/JLRoper/agent-worktree-gui/commit/120a03fddcd138f17d3eac75214233e9575b223d))

### Other

- Give a grown assistant float's room to the open turn's console ([`2f97d55`](https://github.com/JLRoper/agent-worktree-gui/commit/2f97d554e7903e62597645a5ade49895fb27fb2b))
- Settings owns the two read-now gestures, and its groups fold (0.32.0) ([`999706a`](https://github.com/JLRoper/agent-worktree-gui/commit/999706a223a2e41e8b75444d0f6433f600cd7e01))

## v0.31.0 — 2026-10-30 · 1 commit

[`f406a94`](https://github.com/JLRoper/agent-worktree-gui/commit/f406a942270c47f894c580a06fd203c34a567dfd) · [compare v0.30.2...v0.31.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.30.2...v0.31.0)

### Other

- Stop the assistant float jumping the moment a grab starts ([`f406a94`](https://github.com/JLRoper/agent-worktree-gui/commit/f406a942270c47f894c580a06fd203c34a567dfd))

## v0.30.2 — 2026-10-30 · 1 commit

[`1c4e573`](https://github.com/JLRoper/agent-worktree-gui/commit/1c4e5732b14ee343354ca6ccb0dbef841ee04174) · [compare v0.30.1...v0.30.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.30.1...v0.30.2)

### Docs & tests

- docs: audit the always-loaded skill and name the split that would shrink it (#104) ([`1c4e573`](https://github.com/JLRoper/agent-worktree-gui/commit/1c4e5732b14ee343354ca6ccb0dbef841ee04174))

## v0.30.1 — 2026-10-30 · 1 commit

[`6e074ee`](https://github.com/JLRoper/agent-worktree-gui/commit/6e074ee4c3f01531228742583e32bfe36e15907a) · [compare v0.30.0...v0.30.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.30.0...v0.30.1)

### Fixed

- fix: stop the one-stream console being rebuilt under the reader on every poll ([`6e074ee`](https://github.com/JLRoper/agent-worktree-gui/commit/6e074ee4c3f01531228742583e32bfe36e15907a))

## v0.30.0 — 2026-10-30 · 1 commit

[`2db77ec`](https://github.com/JLRoper/agent-worktree-gui/commit/2db77ec3ef1a4598a35035bf2660c9a42f4dbfaf) · [compare v0.29.0...v0.30.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.29.0...v0.30.0)

### Other

- Give the assistant float eight resize grabs that track the pointer (#105) ([`2db77ec`](https://github.com/JLRoper/agent-worktree-gui/commit/2db77ec3ef1a4598a35035bf2660c9a42f4dbfaf))

## v0.29.0 — 2026-10-30 · 1 commit

[`dad67fc`](https://github.com/JLRoper/agent-worktree-gui/commit/dad67fc7cd1663f36dc1673407a9b14e0a20bca6) · [compare v0.28.0...v0.29.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.28.0...v0.29.0)

### Added

- feat: measure the normal console on a real transcript, and gate the wipe (0.29.0) ([`dad67fc`](https://github.com/JLRoper/agent-worktree-gui/commit/dad67fc7cd1663f36dc1673407a9b14e0a20bca6))

## v0.28.0 — 2026-10-29 · 3 commits

[`4916b6e`](https://github.com/JLRoper/agent-worktree-gui/commit/4916b6e8cd7692f1fd01f2b1c3ba93a9830f6d67) · [compare v0.27.0...v0.28.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.27.0...v0.28.0)

### Fixed

- fix: stop the reasoning block collapsing back to a prefix it typed a minute ago (#99) ([`24b1ca1`](https://github.com/JLRoper/agent-worktree-gui/commit/24b1ca1566e2a225290c56f75ebfbcedf4a02e98))

### Docs & tests

- docs: measure the reasoning block on a live turn, and gate the empty read ([`d452bf5`](https://github.com/JLRoper/agent-worktree-gui/commit/d452bf5dcc6d6a332c5a546c9101c2668cc9cfba))

### Other

- chore: 0.28.0 — claim the level the redraw fix and its measurement never moved (#102) ([`4916b6e`](https://github.com/JLRoper/agent-worktree-gui/commit/4916b6e8cd7692f1fd01f2b1c3ba93a9830f6d67))

## v0.27.0 — 2026-10-29 · 1 commit

[`4b7c1c1`](https://github.com/JLRoper/agent-worktree-gui/commit/4b7c1c1ef5871bb234d7ac62a32614873be2b4e0) · [compare v0.26.0...v0.27.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.26.0...v0.27.0)

### Other

- Let the reader switch off any worktree-chart column, from config.json ([`4b7c1c1`](https://github.com/JLRoper/agent-worktree-gui/commit/4b7c1c1ef5871bb234d7ac62a32614873be2b4e0))

## v0.26.0 — 2026-10-29 · 1 commit

[`b6c7c67`](https://github.com/JLRoper/agent-worktree-gui/commit/b6c7c677f4a7dc936a5aad762a16ac7c72b533ca) · [compare v0.25.0...v0.26.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.25.0...v0.26.0)

### Other

- Add New Agent reasoning controls and remove inert YOLO (0.26.0) ([`b6c7c67`](https://github.com/JLRoper/agent-worktree-gui/commit/b6c7c677f4a7dc936a5aad762a16ac7c72b533ca))

## v0.25.0 — 2026-10-29 · 1 commit

[`aea5b9b`](https://github.com/JLRoper/agent-worktree-gui/commit/aea5b9bee77af270ac23fe5810c2e92feaa0e247) · [compare v0.24.2...v0.25.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.24.2...v0.25.0)

### Other

- Give a row a plus that cuts a child worktree from its branch ([`aea5b9b`](https://github.com/JLRoper/agent-worktree-gui/commit/aea5b9bee77af270ac23fe5810c2e92feaa0e247))

## v0.24.2 — 2026-10-29 · 1 commit

[`7c3d8cc`](https://github.com/JLRoper/agent-worktree-gui/commit/7c3d8cce2400a7deb6c4d92caeb8ddd2741c59b5) · [compare v0.24.1...v0.24.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.24.1...v0.24.2)

### Fixed

- fix: open complete tool output in one box (#91) ([`7c3d8cc`](https://github.com/JLRoper/agent-worktree-gui/commit/7c3d8cce2400a7deb6c4d92caeb8ddd2741c59b5))

## v0.24.1 — 2026-10-29 · 1 commit

[`2a9e231`](https://github.com/JLRoper/agent-worktree-gui/commit/2a9e231d2b4dc610c7c929da91ac8baf48e3c4af) · [compare v0.24.0...v0.24.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.24.0...v0.24.1)

### Fixed

- fix: Keep long TODO text inline with its status and actions (#87) ([`2a9e231`](https://github.com/JLRoper/agent-worktree-gui/commit/2a9e231d2b4dc610c7c929da91ac8baf48e3c4af))

## v0.24.0 — 2026-10-29 · 1 commit

[`68864f3`](https://github.com/JLRoper/agent-worktree-gui/commit/68864f3a55319b0b610b814a3172831e5d187f61) · [compare v0.23.0...v0.24.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.23.0...v0.24.0)

### Other

- Let a tree with nothing to land be released (0.24.0) ([`68864f3`](https://github.com/JLRoper/agent-worktree-gui/commit/68864f3a55319b0b610b814a3172831e5d187f61))

## v0.23.0 — 2026-10-29 · 1 commit

[`6842c67`](https://github.com/JLRoper/agent-worktree-gui/commit/6842c67c5d8b64e3778b48d5df9e15c1d902cf7a) · [compare v0.22.0...v0.23.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.22.0...v0.23.0)

### Other

- Give a row a ⟳ that reconciles it: its TODO against its own commits, its description against its own work (#86) ([`6842c67`](https://github.com/JLRoper/agent-worktree-gui/commit/6842c67c5d8b64e3778b48d5df9e15c1d902cf7a))

## v0.22.0 — 2026-10-29 · 2 commits

[`fdc13c4`](https://github.com/JLRoper/agent-worktree-gui/commit/fdc13c40b413c8ed918f4a309775b939677d0eac) · [compare v0.21.0...v0.22.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.21.0...v0.22.0)

### Other

- Pin the once-only tree rename with the three cases the rule names ([`2f3c323`](https://github.com/JLRoper/agent-worktree-gui/commit/2f3c32359460cd937ec558fa426fa1f241c5b2a1))
- Let a worker ask the panel to release its own worktree ([`fdc13c4`](https://github.com/JLRoper/agent-worktree-gui/commit/fdc13c40b413c8ed918f4a309775b939677d0eac))

## v0.21.0 — 2026-10-29 · 1 commit

[`24d61aa`](https://github.com/JLRoper/agent-worktree-gui/commit/24d61aa9e95ea586031ffd055c7cdbc1e6a3820a) · [compare v0.20.0...v0.21.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.20.0...v0.21.0)

### Other

- Fold every tool result into one collapsible box (0.21.0) ([`24d61aa`](https://github.com/JLRoper/agent-worktree-gui/commit/24d61aa9e95ea586031ffd055c7cdbc1e6a3820a))

## v0.20.0 — 2026-10-29 · 1 commit

[`9fa7bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/9fa7bb1d1db9b3486e245f73f23eca1e9a37bd17) · [compare v0.19.1...v0.20.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.19.1...v0.20.0)

### Other

- Give the UNMERGED chip a rebase that catches a child up to its parent ([`9fa7bb1`](https://github.com/JLRoper/agent-worktree-gui/commit/9fa7bb1d1db9b3486e245f73f23eca1e9a37bd17))

## v0.19.1 — 2026-10-29 · 1 commit

[`d431859`](https://github.com/JLRoper/agent-worktree-gui/commit/d4318598ae6f0f2f662cccec9f01ec32dab93657) · [compare v0.19.0...v0.19.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.19.0...v0.19.1)

### Other

- Stop tracking the brief: remove PROMPT.md and ignore it (#81) ([`d431859`](https://github.com/JLRoper/agent-worktree-gui/commit/d4318598ae6f0f2f662cccec9f01ec32dab93657))

## v0.19.0 — 2026-10-29 · 1 commit

[`3958b37`](https://github.com/JLRoper/agent-worktree-gui/commit/3958b373fbefe5eb0ab0d20abc7aa0574a5c4770) · [compare v0.18.0...v0.19.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.18.0...v0.19.0)

### Other

- Close the four console-repaint gaps the flicker tree left open (#80) ([`3958b37`](https://github.com/JLRoper/agent-worktree-gui/commit/3958b373fbefe5eb0ab0d20abc7aa0574a5c4770))

## v0.18.0 — 2026-10-29 · 2 commits

[`81496d9`](https://github.com/JLRoper/agent-worktree-gui/commit/81496d9162913c7af0761b00e9c3d578129e6f30) · [compare v0.17.0...v0.18.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.17.0...v0.18.0)

### Other

- Land local main's unpushed work: data directory, console flicker fix, lane A and B harnesses ([`d63971f`](https://github.com/JLRoper/agent-worktree-gui/commit/d63971f92aaba25358b0f2d44623975d08302c60))
- Ahead / Behind counts the branch against its own copy on the remote ([`81496d9`](https://github.com/JLRoper/agent-worktree-gui/commit/81496d9162913c7af0761b00e9c3d578129e6f30))

## v0.17.0 — 2026-10-28 · 1 commit

[`b396481`](https://github.com/JLRoper/agent-worktree-gui/commit/b3964811fbef03979094a01f9d67a592371258f3) · [compare v0.16.0...v0.17.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.16.0...v0.17.0)

### Other

- Draw an unverified branch in its own word, quoting the project's fetch note (#77) ([`b396481`](https://github.com/JLRoper/agent-worktree-gui/commit/b3964811fbef03979094a01f9d67a592371258f3))

## v0.16.0 — 2026-10-28 · 3 commits

[`7ebf077`](https://github.com/JLRoper/agent-worktree-gui/commit/7ebf0774ca340863c826892a0ca2277cac5a196b) · [compare v0.15.1...v0.16.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.15.1...v0.16.0)

### Other

- Reasoning types out too, on the same words/s the prose uses ([`c5a040f`](https://github.com/JLRoper/agent-worktree-gui/commit/c5a040f5ec90f6b6295c3cd37fb7d314557546da))
- A trimmed burst stays a group, keyed by its own call line ([`6fd22cf`](https://github.com/JLRoper/agent-worktree-gui/commit/6fd22cfcf433042a1559b1d92b4045c41088efdf))
- Pin the branch and PR cells, and give the harnesses one bootstrap and one runner (#76) ([`7ebf077`](https://github.com/JLRoper/agent-worktree-gui/commit/7ebf0774ca340863c826892a0ca2277cac5a196b))

## v0.15.1 — 2026-10-28 · 3 commits

[`2bda568`](https://github.com/JLRoper/agent-worktree-gui/commit/2bda56854d437bd26e8438995df802e0cb3f887b) · [compare v0.15.0...v0.15.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.15.0...v0.15.1)

### Fixed

- fix: hold a LANDED answer until the board has re-adopted its tree ([`7d888ce`](https://github.com/JLRoper/agent-worktree-gui/commit/7d888cea870b4d8519cc86493b194990e944c327))

### Docs & tests

- test: prove the sweep acts on a settled LANDED: YES card, and on nothing else ([`eb3b6dc`](https://github.com/JLRoper/agent-worktree-gui/commit/eb3b6dc70a081dc39ec95dc60195e7c02e35309a))
- docs: enumerate every guard between a local branch and the remote ([`2bda568`](https://github.com/JLRoper/agent-worktree-gui/commit/2bda56854d437bd26e8438995df802e0cb3f887b))

## v0.15.0 — 2026-10-28 · 1 commit

[`df7513e`](https://github.com/JLRoper/agent-worktree-gui/commit/df7513e2c8d27febca61fef8c1c956ed7b816755) · [compare v0.14.0...v0.15.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.14.0...v0.15.0)

### Other

- Let the console fill in at a reading pace: words typed out, lines walking in ([`df7513e`](https://github.com/JLRoper/agent-worktree-gui/commit/df7513e2c8d27febca61fef8c1c956ed7b816755))

## v0.14.0 — 2026-10-27 · 2 commits

[`30a51bb`](https://github.com/JLRoper/agent-worktree-gui/commit/30a51bb94da2b50949ca40f32648fa1aaab56a29) · [compare v0.13.0...v0.14.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.13.0...v0.14.0)

### Added

- feat: check a row against main with an agent, and recycle the tree when it is landed ([`2466ca9`](https://github.com/JLRoper/agent-worktree-gui/commit/2466ca9236801cfbec86a7d7035a77591d0d9031))

### Other

- chore: bump to 0.14.0 for the checked landing ([`30a51bb`](https://github.com/JLRoper/agent-worktree-gui/commit/30a51bb94da2b50949ca40f32648fa1aaab56a29))

## v0.13.0 — 2026-10-27 · 1 commit

[`1a24139`](https://github.com/JLRoper/agent-worktree-gui/commit/1a24139c10684bceb75117da04612ea9bc5b3a33) · [compare v0.12.1...v0.13.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.12.1...v0.13.0)

### Other

- Draw a card as ONE stream: reasoning, calls and their output in the order they happened ([`1a24139`](https://github.com/JLRoper/agent-worktree-gui/commit/1a24139c10684bceb75117da04612ea9bc5b3a33))

## v0.12.1 — 2026-10-27 · 1 commit

[`c0b46d2`](https://github.com/JLRoper/agent-worktree-gui/commit/c0b46d22068c1f555b5ddda3fedfaed70c563d39) · [compare v0.12.0...v0.12.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.12.0...v0.12.1)

### Fixed

- fix: draw the local chip from the remote's answer, and re-read a row whose branch moved (#72) ([`c0b46d2`](https://github.com/JLRoper/agent-worktree-gui/commit/c0b46d22068c1f555b5ddda3fedfaed70c563d39))

## v0.12.0 — 2026-10-27 · 1 commit

[`692c362`](https://github.com/JLRoper/agent-worktree-gui/commit/692c36295a2b3c307d3c61e017d748c12b707dc2) · [compare v0.11.2...v0.12.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.11.2...v0.12.0)

### Other

- Integration: spawn cards, the shared model picker, the command audit and the steward ([`692c362`](https://github.com/JLRoper/agent-worktree-gui/commit/692c36295a2b3c307d3c61e017d748c12b707dc2))

## v0.11.2 — 2026-10-27 · 3 commits

[`d8ae753`](https://github.com/JLRoper/agent-worktree-gui/commit/d8ae7539e3a088c4dcfdf197a2e5bbbc1a179319) · [compare v0.11.1...v0.11.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.11.1...v0.11.2)

### Fixed

- fix: write off a card the gateway answers unknown for, on evidence ([`3293b6c`](https://github.com/JLRoper/agent-worktree-gui/commit/3293b6ce2b470931a27104f62c0a52b0b9d5c713))
- fix: key the quiet alert on the run's own silence, not on the clock ([`643e39c`](https://github.com/JLRoper/agent-worktree-gui/commit/643e39ccd2acb6c194cfabfdfc816f3e4e4ba8e7))

### Other

- Bump to 0.11.2 for the unknown write-off and the quiet alert — patch ([`d8ae753`](https://github.com/JLRoper/agent-worktree-gui/commit/d8ae7539e3a088c4dcfdf197a2e5bbbc1a179319))

## v0.11.1 — 2026-10-26 · 2 commits

[`f27a5b1`](https://github.com/JLRoper/agent-worktree-gui/commit/f27a5b1dbb5b0d2de76bd3224f26b429303b4f16) · [compare v0.11.0...v0.11.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.11.0...v0.11.1)

### Fixed

- fix: read a RESTART line out of the prose that quotes it ([`c0e5069`](https://github.com/JLRoper/agent-worktree-gui/commit/c0e5069b3009e9acd53b4d1670ca194c9ed851b7))

### Other

- Bump to 0.11.1 for the RESTART line the harvest dropped — patch ([`f27a5b1`](https://github.com/JLRoper/agent-worktree-gui/commit/f27a5b1dbb5b0d2de76bd3224f26b429303b4f16))

## v0.11.0 — 2026-10-26 · 1 commit

[`814755b`](https://github.com/JLRoper/agent-worktree-gui/commit/814755b3fba9b17bcd36c176908659b92970faab) · [compare v0.10.3...v0.11.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.10.3...v0.11.0)

### Other

- Give the panel a spawn watchdog so a card nobody starts is named (#67) ([`814755b`](https://github.com/JLRoper/agent-worktree-gui/commit/814755b3fba9b17bcd36c176908659b92970faab))

## v0.10.3 — 2026-10-26 · 2 commits

[`27da6be`](https://github.com/JLRoper/agent-worktree-gui/commit/27da6be27e3ef36db305b63326920a8ae010e8da) · [compare v0.10.2...v0.10.3](https://github.com/JLRoper/agent-worktree-gui/compare/v0.10.2...v0.10.3)

### Other

- Stop the leftover alert firing on a tree a live run holds ([`4316783`](https://github.com/JLRoper/agent-worktree-gui/commit/431678336b88f36bb8bcf3408a244a0d4a794e1f))
- Bump to 0.10.3 for the leftover alert that fired on a held tree — patch ([`27da6be`](https://github.com/JLRoper/agent-worktree-gui/commit/27da6be27e3ef36db305b63326920a8ae010e8da))

## v0.10.2 — 2026-10-26 · 2 commits

[`df5905e`](https://github.com/JLRoper/agent-worktree-gui/commit/df5905e89614c0e316cc5624243b431efc03396c) · [compare v0.10.1...v0.10.2](https://github.com/JLRoper/agent-worktree-gui/compare/v0.10.1...v0.10.2)

### Other

- Attach the fold note's button on the reload path, and name the row it fetches ([`4f7e00c`](https://github.com/JLRoper/agent-worktree-gui/commit/4f7e00c25435f435e8b3ad0f808e27923e0e3a96))
- Bump to 0.10.2 for the fold note's clickable reload path — patch ([`df5905e`](https://github.com/JLRoper/agent-worktree-gui/commit/df5905e89614c0e316cc5624243b431efc03396c))

## v0.10.1 — 2026-10-26 · 2 commits

[`4410d38`](https://github.com/JLRoper/agent-worktree-gui/commit/4410d38a8e53ddb9b94b5d0f7be0760f0059bef3) · [compare v0.10.0...v0.10.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.10.0...v0.10.1)

### Other

- Define the push guard's allow_push above its first call, so the env grant bypasses ([`d18aba2`](https://github.com/JLRoper/agent-worktree-gui/commit/d18aba258a8e5a6078ca3cb2b1e3b7b6a2967a48))
- Bump to 0.10.1 for the push guard's bypass — patch ([`4410d38`](https://github.com/JLRoper/agent-worktree-gui/commit/4410d38a8e53ddb9b94b5d0f7be0760f0059bef3))

## v0.10.0 — 2026-10-26 · 2 commits

[`5697d08`](https://github.com/JLRoper/agent-worktree-gui/commit/5697d083c38ae0cb06c7ce728d26db7523b933ed) · [compare v0.9.0...v0.10.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.9.0...v0.10.0)

### Other

- Hide the console window on every child the panel starts ([`c7170a0`](https://github.com/JLRoper/agent-worktree-gui/commit/c7170a007e8da4a6e4e378cee6628015933f618d))
- Bump to 0.10.0 for the child-process audit gate — minor ([`5697d08`](https://github.com/JLRoper/agent-worktree-gui/commit/5697d083c38ae0cb06c7ce728d26db7523b933ed))

## v0.9.0 — 2026-10-26 · 3 commits

[`999289a`](https://github.com/JLRoper/agent-worktree-gui/commit/999289ad76bee39cfa458e15a279acb7d868d9f4) · [compare v0.8.1...v0.9.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.8.1...v0.9.0)

### Other

- Rows: stack each TODO item's facts as indented bullets under its line (#61) ([`4156a1a`](https://github.com/JLRoper/agent-worktree-gui/commit/4156a1aa4dff38f57c4facf1ab743754fcb0bfff))
- Give the assistant float a real fullscreen mode, and a composer that cannot be clipped ([`3d4203d`](https://github.com/JLRoper/agent-worktree-gui/commit/3d4203de47aa8ec37c5353928b1b625839c1bd65))
- Bump version to 0.9.0 — minor: a new reader-facing affordance ([`999289a`](https://github.com/JLRoper/agent-worktree-gui/commit/999289ad76bee39cfa458e15a279acb7d868d9f4))

## v0.8.1 — 2026-10-26 · 2 commits

[`8b4b1f0`](https://github.com/JLRoper/agent-worktree-gui/commit/8b4b1f027787c7f4b5ed107947ea2602ea95e7a3) · [compare v0.8.0...v0.8.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.8.0...v0.8.1)

### Docs & tests

- docs: SETUP prerequisites now match what the machine measures ([`0d8b38d`](https://github.com/JLRoper/agent-worktree-gui/commit/0d8b38dba84b09f47af4d39aff4dfa48b6285920))

### Other

- Bump to 0.8.1 for the SETUP prerequisites — patch ([`8b4b1f0`](https://github.com/JLRoper/agent-worktree-gui/commit/8b4b1f027787c7f4b5ed107947ea2602ea95e7a3))

## v0.8.0 — 2026-10-26 · 13 commits

[`0c8bba6`](https://github.com/JLRoper/agent-worktree-gui/commit/0c8bba6e9851c30c7561e334efa424c7cfbfde6c) · [compare v0.7.1...v0.8.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.7.1...v0.8.0)

### Docs & tests

- docs: index the review's findings per phase, with one checklist each ([`a14aada`](https://github.com/JLRoper/agent-worktree-gui/commit/a14aada75b66d669b17b4f99a7a44c58ff1243e6))
- test: npm test runs node:test, and boots the real server to assert routes ([`fff8ef6`](https://github.com/JLRoper/agent-worktree-gui/commit/fff8ef64a0ce3ea962d88fe66e4b4eced5ce264d))
- docs: mark phase 0 landed, with the counts the suite printed ([`cc76cad`](https://github.com/JLRoper/agent-worktree-gui/commit/cc76cad147b3019243dae38c768879d742237b84))
- test: give the sandbox its own discovery cache, so the real one is not swept ([`321be15`](https://github.com/JLRoper/agent-worktree-gui/commit/321be15eb1a943fe1108afc1c199ef5a9fb87b12))
- docs: record the running-board check and the blank-page A/B ([`284ee2d`](https://github.com/JLRoper/agent-worktree-gui/commit/284ee2d408a982ac92e80f0d41544174f22b8694))
- docs: the harness cache leak belongs in the phase record ([`8afb068`](https://github.com/JLRoper/agent-worktree-gui/commit/8afb068569ea5d7836a5fdcde5ae68424e5b42ab))
- test: scope npm test to test/*.test.js, so a nested worktree is not scanned ([`ca15de5`](https://github.com/JLRoper/agent-worktree-gui/commit/ca15de56ce72533dc56112b60e7852fd3cc438df))
- test: aim the auth assertions at the boundary main now draws ([`7ea9e08`](https://github.com/JLRoper/agent-worktree-gui/commit/7ea9e08b7e144f3335ad570c564df63cbdbadd8a))

### Other

- auth: /api/refresh, /api/visible, /api/fetch and /api/reload now fail closed ([`6571e44`](https://github.com/JLRoper/agent-worktree-gui/commit/6571e44eb17e0467240b64cd931e9ef5b34f31f8))
- open-url: drop cmd.exe from the opener, so a query string is not a command ([`5c1a80f`](https://github.com/JLRoper/agent-worktree-gui/commit/5c1a80fa5c4e00c5b9375001de14dddbfd2d7570))
- engines: require Node 22.5 in every place that advertises a floor ([`210b027`](https://github.com/JLRoper/agent-worktree-gui/commit/210b027aefb262e1a8f6ac9cd67c6bc1fe144606))
- errors: a fault answers 500 and is logged, and the state.db failure is named ([`8d98e61`](https://github.com/JLRoper/agent-worktree-gui/commit/8d98e61a30f07a2accc44201d652abede406ee86))
- Bump to 0.8.0 for the test harness and the honest error contract — minor ([`0c8bba6`](https://github.com/JLRoper/agent-worktree-gui/commit/0c8bba6e9851c30c7561e334efa424c7cfbfde6c))

## v0.7.1 — 2026-10-26 · 2 commits

[`e8acc27`](https://github.com/JLRoper/agent-worktree-gui/commit/e8acc27257593d8205170668517afd6206756a2b) · [compare v0.7.0...v0.7.1](https://github.com/JLRoper/agent-worktree-gui/compare/v0.7.0...v0.7.1)

### Other

- Keep the space the reader typed when a repaint rewrites the box ([`7a8d2a7`](https://github.com/JLRoper/agent-worktree-gui/commit/7a8d2a7bdea3bcf623286c5a5b7f570ebb427071))
- Bump to 0.7.1 for a fix: the repaint no longer eats a typed space ([`e8acc27`](https://github.com/JLRoper/agent-worktree-gui/commit/e8acc27257593d8205170668517afd6206756a2b))

## v0.7.0 — 2026-10-26 · 2 commits

[`78e2145`](https://github.com/JLRoper/agent-worktree-gui/commit/78e2145aabd04f388ffae9f02114b4cc91c7e129) · [compare v0.6.0...v0.7.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.6.0...v0.7.0)

### Other

- Give the assistant an aggressive switch that hands your settings back ([`8ad8307`](https://github.com/JLRoper/agent-worktree-gui/commit/8ad8307bf6c3d7cd7a664a091fe0d8a71ee66d8a))
- Bump to 0.7.0 for the aggressive switch, a new capability ([`78e2145`](https://github.com/JLRoper/agent-worktree-gui/commit/78e2145aabd04f388ffae9f02114b4cc91c7e129))

## v0.6.0 — 2026-10-26 · 1 commit

[`8ebc0f5`](https://github.com/JLRoper/agent-worktree-gui/commit/8ebc0f5d7bba8cc6bc3b4f919ed692315df08f79) · [compare v0.5.0...v0.6.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.5.0...v0.6.0)

### Added

- feat: give every worktree a TODO list its agents keep, and show the oldest open item ([`8ebc0f5`](https://github.com/JLRoper/agent-worktree-gui/commit/8ebc0f5d7bba8cc6bc3b4f919ed692315df08f79))

## v0.5.0 — 2026-10-26 · 1 commit

[`4480cf2`](https://github.com/JLRoper/agent-worktree-gui/commit/4480cf2c0a11190bf754addd41a1b180773f9b07) · [compare v0.4.0...v0.5.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.4.0...v0.5.0)

### Other

- Stream the whole tool result, and let the panel's fold open on a click (#57) ([`4480cf2`](https://github.com/JLRoper/agent-worktree-gui/commit/4480cf2c0a11190bf754addd41a1b180773f9b07))

## v0.4.0 — 2026-10-26 · 3 commits

[`3470b18`](https://github.com/JLRoper/agent-worktree-gui/commit/3470b18b48f2b64bc9c5bd8ba38bcab178c1d147) · [compare v0.3.0...v0.4.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.3.0...v0.4.0)

### Other

- Show what each session has spent, in tokens and in dollars ([`6060c03`](https://github.com/JLRoper/agent-worktree-gui/commit/6060c03a26de443d1105b3f612f878fcdaf7b05a))
- Prove the counts hold at a narrow window, and derive the anchor a compaction leaves ([`b06e555`](https://github.com/JLRoper/agent-worktree-gui/commit/b06e5555a04e6204bd2ab5891bb7cd61c97e1d07))
- Link the branch column to the remote, and default every new worktree to local only ([`3470b18`](https://github.com/JLRoper/agent-worktree-gui/commit/3470b18b48f2b64bc9c5bd8ba38bcab178c1d147))

## v0.3.0 — 2026-10-26 · 68 commits

[`c60805d`](https://github.com/JLRoper/agent-worktree-gui/commit/c60805d9d8c6badf78dd6649839ec51859091ecd) · [compare v0.2.0...v0.3.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.2.0...v0.3.0)

### Added

- feat(version): advise, gate and write the version bump, and refuse a push without one ([`320dd59`](https://github.com/JLRoper/agent-worktree-gui/commit/320dd59440b2f31c9a3067c03c892f8c841e0ee5))

### Other

- Refuse a commit subject that names no symptom, and prune branches by PR state (#13) ([`d853cdb`](https://github.com/JLRoper/agent-worktree-gui/commit/d853cdb65517e7c1141732524c3b40093021d3d3))
- Make the commit-msg hook executable in the index so a non-Windows clone runs it (#14) ([`4c3152c`](https://github.com/JLRoper/agent-worktree-gui/commit/4c3152ca969919e2601156d48357d286d5660af3))
- Give the assistant a charter file the panel injects every turn ([`41774c8`](https://github.com/JLRoper/agent-worktree-gui/commit/41774c877ecf2dd871f97b9fa6a82d6752f043b7))
- Add a Charter tab beside Scratchpad that reads and edits the file ([`785ef52`](https://github.com/JLRoper/agent-worktree-gui/commit/785ef5207d9fce4d627c54c095ff1501ce75155f))
- Prove the charter's seed, injection, writers and routes ([`095f3ca`](https://github.com/JLRoper/agent-worktree-gui/commit/095f3caf7443424d15e9ca35fe75a3f4c7e269cc))
- Leave the seeded charter room to keep taking entries ([`ea68fdf`](https://github.com/JLRoper/agent-worktree-gui/commit/ea68fdfeafaa23464db9ad257a496cfa6c58e466))
- Name a worktree once, and offer a name read from the work (#17) ([`ca5d252`](https://github.com/JLRoper/agent-worktree-gui/commit/ca5d252d807d69c17985ef995094c78a157ff4d7))
- Let the board bind every interface by default, so a LAN browser can reach it ([`881ef2e`](https://github.com/JLRoper/agent-worktree-gui/commit/881ef2ed935c9690a1df0f92e0ae59a8faac50fe))
- Show what each branch was started to do above its merge state (#20) ([`a93fefc`](https://github.com/JLRoper/agent-worktree-gui/commit/a93fefca7653cd23cd53ec5b7de44eb298988829))
- Hold worktrees whose last activity is older than N days out of the chart (#21) ([`ae82c3f`](https://github.com/JLRoper/agent-worktree-gui/commit/ae82c3fc48b8677be187699087b5bf4e70925a62))
- Keep the chart's show-all choice across a reload, not only in localStorage (#22) ([`8b401e3`](https://github.com/JLRoper/agent-worktree-gui/commit/8b401e305cf202f82cc9091f7b0a2f99d39db33d))
- Put the chart's age collapse under a browser proof, reload included (#23) ([`598de3a`](https://github.com/JLRoper/agent-worktree-gui/commit/598de3a13c6ac0e15c1ecd4eab986d692fef631e))
- Open the assistant float with a bare A, and pin it open against the press that dismisses ([`ae528c7`](https://github.com/JLRoper/agent-worktree-gui/commit/ae528c71df3c5692d5676de645ad9732e97b9145))
- Tell a run to ask in prose when the gateway build cannot deliver a clarify question ([`e0b2ee0`](https://github.com/JLRoper/agent-worktree-gui/commit/e0b2ee0930f0182c54f5ff7c00fe5a29f4588101))
- Re-attach a restored run the gateway still has instead of writing it off (#27) ([`25dd9d3`](https://github.com/JLRoper/agent-worktree-gui/commit/25dd9d3b47fbfd1d2c59f59a78b2be992c752cd8))
- Give an interrupted card whose run may still be live its own re-attach chip (#28) ([`154f8c4`](https://github.com/JLRoper/agent-worktree-gui/commit/154f8c474d7607e25d496cc5c1169efd3b5ac145))
- Pick a detached card up from the not-running pill, not a chip of its own (#29) ([`a095251`](https://github.com/JLRoper/agent-worktree-gui/commit/a095251b7c1bab81f26e6a482f25ff4f6f615d44))
- Stop the source calling the pill a NOT-RUNNABLE chip (#30) ([`6f5f0f8`](https://github.com/JLRoper/agent-worktree-gui/commit/6f5f0f8d2a08315c9d5ac63439fdc753ad10cd82))
- Find a row's PR by the tree's tag when the panel renamed its branch (#31) ([`01edc20`](https://github.com/JLRoper/agent-worktree-gui/commit/01edc208d8418a28bcf0c67acac5c75d3df0bf22))
- Stop a branch that only tracks main being given a fork's PR (#32) ([`e8c668f`](https://github.com/JLRoper/agent-worktree-gui/commit/e8c668f883edfcfe9d45ec59dca4522161a7135f))
- Refuse a reply into a worker that is already turning (#33) ([`12dac86`](https://github.com/JLRoper/agent-worktree-gui/commit/12dac864c953aa5e65e83447d106696d06cd12f4))
- Read the gateway's own clarify flag, and name the local patch as the fix ([`2b4d88f`](https://github.com/JLRoper/agent-worktree-gui/commit/2b4d88f7e782e84ed33a3c28424dfbbb08bc5d19))
- Move the board's pure format helpers out of app.js into core/dom-format.js ([`3fa9811`](https://github.com/JLRoper/agent-worktree-gui/commit/3fa981103d908fb560c3164ab0f1aa1aeb86b4f7))
- Move the attachment chips and their drop listeners out of app.js ([`7f577e7`](https://github.com/JLRoper/agent-worktree-gui/commit/7f577e760cf991b522c3e387cbe4a0242bc8102f))
- Move the NOT-RUNNING rotation out of app.js into board/hot.js ([`7afec91`](https://github.com/JLRoper/agent-worktree-gui/commit/7afec91bf83e3ffd8139ffb517c6c52af89190fd))
- Move the panel's HTTP calls and its token out of app.js ([`d6fcd08`](https://github.com/JLRoper/agent-worktree-gui/commit/d6fcd08f502dd855344ed6b76e6daed83d7e8ae7))
- Move the SSE stream and its thirteen handlers out of app.js ([`8df2b56`](https://github.com/JLRoper/agent-worktree-gui/commit/8df2b561f289ec6eab98c2f41b6475afe7cc82c1))
- Fold the second tool-result unwrapper into tool-text, and drop the dead dropRow ([`81946cb`](https://github.com/JLRoper/agent-worktree-gui/commit/81946cb31fbf3d2ceff15879968810852eaad341))
- Move the assistant's knobs, rule table and sanitisers into lib/assistant/config.js ([`80ac7d2`](https://github.com/JLRoper/agent-worktree-gui/commit/80ac7d22417e93c9eebc35110a1ac31e27aa14d5))
- Move reading a turn into lib/assistant/read.js ([`8334eef`](https://github.com/JLRoper/agent-worktree-gui/commit/8334eefcea1acd53110fd0060d13b9316b25dd26))
- Move the three judgements that turn prose into an alert into lib/assistant/match.js ([`d64d617`](https://github.com/JLRoper/agent-worktree-gui/commit/d64d617f2f35e0cc972c8a28a215c871d2cc4b54))
- Move the action-line grammar into lib/assistant/actions.js, written once ([`36e5245`](https://github.com/JLRoper/agent-worktree-gui/commit/36e524508ccf8968a2d1b2d7fdcce6b6125400a7))
- Move assistant.json's file IO into lib/assistant/store-file.js ([`f3bc509`](https://github.com/JLRoper/agent-worktree-gui/commit/f3bc509611cbec1c1696464a9a35ae23fb4bae13))
- End the new assistant modules on one CRLF, not a stray CR ([`50c6fda`](https://github.com/JLRoper/agent-worktree-gui/commit/50c6fdaf986621c734018e11a1e270336f20ec3e))
- Move the charter file's IO into lib/assistant/charter-file.js ([`e4733f4`](https://github.com/JLRoper/agent-worktree-gui/commit/e4733f4555dad600d2169201b671e231c8f14295))
- Stop the assistant's state() from pruning the wake list while it reads ([`5828f43`](https://github.com/JLRoper/agent-worktree-gui/commit/5828f439e9a450ffb30c4e2bb7c6327c65195f54))
- Put a model's price and coding rating beside it in the picker ([`21030ac`](https://github.com/JLRoper/agent-worktree-gui/commit/21030ac7220bf1d0e8bce6a30d631b1b94fc089a))
- Make the description strip a bullet list, folded on expand (#38) ([`a5628a8`](https://github.com/JLRoper/agent-worktree-gui/commit/a5628a80fa464f3dde0981963f50d4832d67da0a))
- Queue a reply on Ctrl+Enter, the same press the Queue reply button makes (#39) ([`61662e9`](https://github.com/JLRoper/agent-worktree-gui/commit/61662e9d8c34a265c5d3afac98cb0d160ba80c5c))
- Restore the merge state detail: every commit listed, file lists folded (#40) ([`4597bd0`](https://github.com/JLRoper/agent-worktree-gui/commit/4597bd0f1aad2e43af1e06d5fc3363ea9ae582e3))
- Swap the reply box's gestures: Ctrl+Enter steers, Enter holds the reply (#42) ([`f893497`](https://github.com/JLRoper/agent-worktree-gui/commit/f8934972c13b5ef0cb75c2acc2d21363cd8222f2))
- Draw a diff as a framed two-sided window and a file body as a folded code box (#43) ([`26aec76`](https://github.com/JLRoper/agent-worktree-gui/commit/26aec7645a865c4855feef6861bee70a019b1a5f))
- Let a queued reply be taken back with a × on its own entry ([`ab2b51f`](https://github.com/JLRoper/agent-worktree-gui/commit/ab2b51f32acd658c15f73d366cb859908740a7bf))
- Edit a held reply in place, and hold it while it is being edited ([`decbdbc`](https://github.com/JLRoper/agent-worktree-gui/commit/decbdbc456af221bd45ccd837bce64f2df334737))
- Let a reader lift a console or thinking block with a hover copy button ([`57ee79d`](https://github.com/JLRoper/agent-worktree-gui/commit/57ee79d2dafd2a0f3dd323b851e7cc0fb15bfe90))
- Collapse a big paste into one inline chip the reader can quote, unfold and delete ([`11552c7`](https://github.com/JLRoper/agent-worktree-gui/commit/11552c7c0b9ae2914920b454c6c10ef76c5dc4a3))
- Prove the paste chip in a real browser, and point the two key suites at its reader ([`d841d0d`](https://github.com/JLRoper/agent-worktree-gui/commit/d841d0dce86abe19d4473b79e86862d5132b43fe))
- Read the reply box through readBox where the queued-reply cancel needs its text ([`70cc7d0`](https://github.com/JLRoper/agent-worktree-gui/commit/70cc7d0b5345682c1c4148a9f634d7cc817a709a))
- Read the reply box through readBox in the held-reply editor's own suite ([`354b201`](https://github.com/JLRoper/agent-worktree-gui/commit/354b2011c5b78b303c2ba85d9fad63a2fef60739))
- Show COMPLETE on a finished card, and queue one ask instead of nudging it ([`2d1077d`](https://github.com/JLRoper/agent-worktree-gui/commit/2d1077d6d3d19148cd95ccc3c7a046c45a37f4ae))
- Find the pre-change build by content, not by HEAD~1 ([`d465542`](https://github.com/JLRoper/agent-worktree-gui/commit/d4655424d9dd3dddd3c29a708f8c3280634da8ba))
- Show the assistant's message board in a tab, so what it sent and got back is readable ([`5eca573`](https://github.com/JLRoper/agent-worktree-gui/commit/5eca5734e62083dfdcbbf6316721fb0da84f3208))
- Say where a tool result is cut, and what raises the cap ([`ec2d993`](https://github.com/JLRoper/agent-worktree-gui/commit/ec2d993894d1c37932e6287c22c73e4f08f319d7))
- Hold a 429 turn for a run slot instead of failing it ([`45d5317`](https://github.com/JLRoper/agent-worktree-gui/commit/45d53171e87e15e1dcfb0f1d9daee613095dd10f))
- Say "waiting for a slot" on a held turn instead of "FAILED" ([`de6dfb9`](https://github.com/JLRoper/agent-worktree-gui/commit/de6dfb990ffc85e364457c0e78bcfa48cc08faa2))
- Prove the 429 hold against a stand-in gateway and a real browser ([`1780d51`](https://github.com/JLRoper/agent-worktree-gui/commit/1780d512fe44dbd8ae19c9f4e01dae7c727ad4bd))
- Put a console diff's real lines in its frame, new side first, and let a call fold ([`bdff6db`](https://github.com/JLRoper/agent-worktree-gui/commit/bdff6db0a473cc64de4acf814dce35a22ba7724e))
- Give hermesHome its own module, so reading the config stops reaching into the run supervisor ([`5f051cd`](https://github.com/JLRoper/agent-worktree-gui/commit/5f051cdc8239fab9be711bacb1691fd341325e91))
- Move the HTTP layer out of server.js, and hand it the two things it read by closure ([`82b1e07`](https://github.com/JLRoper/agent-worktree-gui/commit/82b1e07a2617817bf0f5edf5e66278df9a239608))
- Ask the spawn question in one place instead of three, and stop deriving the owner path twice ([`fc4ff03`](https://github.com/JLRoper/agent-worktree-gui/commit/fc4ff0353aacb5eea764cf5680c68f4304801676))
- Move the description harvest out of server.js, and give it the two stores it walks ([`ca4dd7e`](https://github.com/JLRoper/agent-worktree-gui/commit/ca4dd7e1cc6d602886ac5f567e51eb1499631fa5))
- Lift the event-to-console translator into its own module, with the tree-measuring helpers it shares ([`d0c0d15`](https://github.com/JLRoper/agent-worktree-gui/commit/d0c0d15af0e24041acccea9686c7577864f0c585))
- Read the Hermes session store from the one home, not from a third copy of hermesHome ([`6525df3`](https://github.com/JLRoper/agent-worktree-gui/commit/6525df332fb179249204eced7372773e1df83003))
- Refuse an unborn-HEAD spawn through the assistant too, not only through the card ([`7a47a99`](https://github.com/JLRoper/agent-worktree-gui/commit/7a47a99696c86869b8ffedf612dbe3b49ba4c805))
- Rank rows, projects and agent cards by a sliding average of liveness events ([`304e429`](https://github.com/JLRoper/agent-worktree-gui/commit/304e4297c8b404105e905107c7b383e144d522a7))
- Keep a row's card ranking when its cards are momentarily gone ([`62cf9e0`](https://github.com/JLRoper/agent-worktree-gui/commit/62cf9e0ae49c36ccaaf93c6cdacfa880370d590d))
- chore(version): bump to 0.3.0, a new gate that breaks nothing ([`c60805d`](https://github.com/JLRoper/agent-worktree-gui/commit/c60805d9d8c6badf78dd6649839ec51859091ecd))

## v0.2.0 — 2026-10-23 · 341 commits

[`861652e`](https://github.com/JLRoper/agent-worktree-gui/commit/861652ed00589c5133500d902ab0ff75f195f034) · [compare v0.1.0...v0.2.0](https://github.com/JLRoper/agent-worktree-gui/compare/v0.1.0...v0.2.0)

### Other

- Fix the name: agent-wroktree-gui -> agent-worktree-gui ([`4331c3b`](https://github.com/JLRoper/agent-worktree-gui/commit/4331c3beaf46086f629f74a8158a38a3fccb7404))
- Add agent-executable setup: SETUP.md, setup.cmd / setup.sh ([`cd45a9c`](https://github.com/JLRoper/agent-worktree-gui/commit/cd45a9ca45f824eac541450b6d1d4bae438208cb))
- Skip configured projects that are not on this machine ([`fb49c2b`](https://github.com/JLRoper/agent-worktree-gui/commit/fb49c2be5792cbabc84f49187783b29a47fc646c))
- Spawn an agent into an existing worktree, and run a second instance ([`dd492eb`](https://github.com/JLRoper/agent-worktree-gui/commit/dd492eb3e68040a9126e672852cf38bf75fa71a0))
- Show the panel's own agents on the worktree rows, and jump from row to agent ([`7669563`](https://github.com/JLRoper/agent-worktree-gui/commit/7669563f6911dc7550537f431cc59c3b65738b7b))
- Share in-flight liveness probes and stop overlapping passes ([`1d2d99f`](https://github.com/JLRoper/agent-worktree-gui/commit/1d2d99f263086d441283d434b2fe4fdcb461cf17))
- Add a Docker front door and the plan for local containerisation ([`5af990e`](https://github.com/JLRoper/agent-worktree-gui/commit/5af990efb0f902b948720d1f71a62fa736b519b0))
- Add a hermes worktree-audit discovery engine, opt-in, plus /api/cleanup ([`7e93716`](https://github.com/JLRoper/agent-worktree-gui/commit/7e93716e470b2731a030687c2b2076a0d12e140c))
- Group projects in a folder accordion, with a sibling folder for strays ([`bfb4d66`](https://github.com/JLRoper/agent-worktree-gui/commit/bfb4d6606f9ef38de94e79e82f41f63dd6a8f650))
- Add docker/redeploy.cmd: restart the panel and recreate the front door ([`e5e0489`](https://github.com/JLRoper/agent-worktree-gui/commit/e5e0489cde47444f31d60d7bdbb3f09ae511c37d))
- Drop projects the server no longer reports, and count the live ones ([`6c0e135`](https://github.com/JLRoper/agent-worktree-gui/commit/6c0e135a0693204af57c472377b5bdd4bf261139))
- Folder header: collapse-all button and a clone box ([`96bdc09`](https://github.com/JLRoper/agent-worktree-gui/commit/96bdc095fcc0e6356967b3574566e48103c3d355))
- Serve agent approval prompts in the panel ([`c4df33c`](https://github.com/JLRoper/agent-worktree-gui/commit/c4df33cfd54b58d1141bc1d639c2d41a841a5334))
- Life column: time since we last saw this worktree alive, plus a ring to the next read ([`3ca0fd0`](https://github.com/JLRoper/agent-worktree-gui/commit/3ca0fd0cd88ea00852d0551d247be3572dd9f6dc))
- Make the next-read ring tell the truth, and give the scheduler room to keep it ([`103ded6`](https://github.com/JLRoper/agent-worktree-gui/commit/103ded6e6041063cea283d2c86eb20fc0f21efc2))
- Boot the board without fetching, and read projects in parallel ([`48ca193`](https://github.com/JLRoper/agent-worktree-gui/commit/48ca19337f5c695a4344597996a1b395bb7b787c))
- Count the boot pass as a read, and widen the coasting cadences to fit the pool ([`7d9b354`](https://github.com/JLRoper/agent-worktree-gui/commit/7d9b3540fc25e745cad3fde99200f4717ab2dbfd))
- Fold each agent turn to its request line, and make a running turn show up in the rows ([`3d6ebb8`](https://github.com/JLRoper/agent-worktree-gui/commit/3d6ebb8577c9f1a37fd9fdf7868e117b13728670))
- Give the page its own zoom, paint live/agent chips violet, and order rows by what is happening ([`06ab52b`](https://github.com/JLRoper/agent-worktree-gui/commit/06ab52b4f8ea2dc76edf38824d9fd24d4a508536))
- Front-end + scan efficiency: fewer git spawns, less DOM, gzip, and a quiet client ([`70f0803`](https://github.com/JLRoper/agent-worktree-gui/commit/70f080314b1ea81852efd73f4beabd44a4f492b8))
- Collapse the New agent and Agents cards from their title rows ([`ddcd433`](https://github.com/JLRoper/agent-worktree-gui/commit/ddcd4336330c52a2883bf1348965e7a515abddf7))
- Pull one chat out to fill the window, and stay on the newest output ([`fcac95f`](https://github.com/JLRoper/agent-worktree-gui/commit/fcac95f4d91c423a367371affc4b189a2ac56783))
- Place Hermes sessions by what they are working on, not where they started ([`f59c1a3`](https://github.com/JLRoper/agent-worktree-gui/commit/f59c1a39d5a713eedddd73da134ba055e12d9f1e))
- Clear one agent session from its card ([`405e962`](https://github.com/JLRoper/agent-worktree-gui/commit/405e962aab3e3a043ea54abcdeae886abec9a61a))
- Life and its next-read ring share one line ([`ba7ce34`](https://github.com/JLRoper/agent-worktree-gui/commit/ba7ce34c595a2a21800d9fef2bf15811b9c944e4))
- Sending a reply folds the turn you were reading ([`700a73e`](https://github.com/JLRoper/agent-worktree-gui/commit/700a73edecbdb851d2f7c72b09d12d51cd15c5ec))
- Unfold the card you just aimed at ([`466d7bb`](https://github.com/JLRoper/agent-worktree-gui/commit/466d7bb9d32baa34a5e08f86a50e1f879a9c0742))
- Agents belong to a worktree; the panel now says which ([`d49003f`](https://github.com/JLRoper/agent-worktree-gui/commit/d49003f7b0975b6b61669629b7c8c1af15c00ca2))
- Attach an unattached agent to a worktree, and colour the status words ([`e019ea9`](https://github.com/JLRoper/agent-worktree-gui/commit/e019ea94ca17d4ca1585a09ecb05b47c01c3c222))
- Attach where the agent already is, and only ask when that is not obvious ([`aa77a56`](https://github.com/JLRoper/agent-worktree-gui/commit/aa77a56d96f9be910420e76f239df39866e5304d))
- Mark every agent row with the panel's ⧉ glyph ([`ce668e0`](https://github.com/JLRoper/agent-worktree-gui/commit/ce668e06a2a1e21e1deb3fd8f06d54714f246620))
- Keep the reader's place while an agent is running ([`ead2909`](https://github.com/JLRoper/agent-worktree-gui/commit/ead290943e5af178d3bc500c75607dceebcda872))
- Paint the project's panel-agent chip violet, with the ⧉ mark ([`ef73237`](https://github.com/JLRoper/agent-worktree-gui/commit/ef73237746dd053b5b12f31f84096bab00259294))
- Project panel-agent chip: violet while working, amber when everything is idle ([`00bf525`](https://github.com/JLRoper/agent-worktree-gui/commit/00bf5254a66ce16ac5409bc5d1b7d2055859a103))
- Stop losing live sessions that never write last_activity_at ([`57571fa`](https://github.com/JLRoper/agent-worktree-gui/commit/57571fa5bcfd47120a44c5a64631b017efa6a082))
- Collapse all: one button for the whole board, left of Pause ([`c86ee6d`](https://github.com/JLRoper/agent-worktree-gui/commit/c86ee6d1a8c213ee19fe96296d7182f9f2f4190f))
- Each folder can show all its projects, or only the ones touched this week ([`44e3fd9`](https://github.com/JLRoper/agent-worktree-gui/commit/44e3fd9de778c89cb2840d5059a79d954cd8f595))
- Collapse all folds the folders too, and moves left of Refresh now ([`4bf96c5`](https://github.com/JLRoper/agent-worktree-gui/commit/4bf96c5623bb62a565a546d08ba3406576a7a4a9))
- Rank projects by what is happening, and only freeze the folder being read ([`02e8ed5`](https://github.com/JLRoper/agent-worktree-gui/commit/02e8ed5c779844ef866537ad4ab82e4da741846f))
- Attach agents the moment they exist, and stop losing ownership on restart ([`00c7a71`](https://github.com/JLRoper/agent-worktree-gui/commit/00c7a71ed1cc12763b1f2600474b0a0f3366754e))
- Fold a worktree's git/commit/diff detail into one accordion line ([`ff3407d`](https://github.com/JLRoper/agent-worktree-gui/commit/ff3407d788396297bd7b632a0cec5b3c672ee9cb))
- Stop the board flashing "no git repos found" for the first minute after a start ([`ac93a50`](https://github.com/JLRoper/agent-worktree-gui/commit/ac93a5000fd8026c3445b1a856e985ddf1a1a671))
- No control inside an agent's head row may fold the card ([`2b70a87`](https://github.com/JLRoper/agent-worktree-gui/commit/2b70a8781d49e2446fc875c18f7185717862c7ca))
- Attach unfolds a minimized card before showing its picker ([`677fc0e`](https://github.com/JLRoper/agent-worktree-gui/commit/677fc0e0a1c4f83e7359e216895f12743db800f7))
- Settings: let the panel wear a different interface font ([`a76a40b`](https://github.com/JLRoper/agent-worktree-gui/commit/a76a40ba70440fde8534b32651ed91267aa7e9fc))
- Two font settings: the panel's text and the terminal's text ([`413b6c8`](https://github.com/JLRoper/agent-worktree-gui/commit/413b6c8ec3dab0714bdd80754fd703a055736f60))
- Settings is reachable three ways: gear, Ctrl+, and the title ([`d41975f`](https://github.com/JLRoper/agent-worktree-gui/commit/d41975f701a146cdd074ee4f16fddbafdb783daa))
- Spawn takes you to the agent: unfold its folder, project and row, then scroll to it ([`2e55532`](https://github.com/JLRoper/agent-worktree-gui/commit/2e55532bc6b17df1da426dbf4a6cf3118fb53ff6))
- Page a conversation's turns five at a time ([`4098172`](https://github.com/JLRoper/agent-worktree-gui/commit/4098172e64fc8c81fd2b79f5e83c8b8a83bf8e94))
- Star a turn to keep it above the paged turns ([`6e418ed`](https://github.com/JLRoper/agent-worktree-gui/commit/6e418edac75550f17218dd3816f5f111ab94a2a9))
- Fold the liveness evidence, keeping its strongest line in view ([`3b9d297`](https://github.com/JLRoper/agent-worktree-gui/commit/3b9d297062182e203f70f6dc1f8c62c18ac0eaf8))
- Make the pin star half again as big ([`79212bf`](https://github.com/JLRoper/agent-worktree-gui/commit/79212bf20f2a919c9d2707a1b28d44e12e4dcd7d))
- Tab the expanded git and liveness detail under their headers ([`0b9fab7`](https://github.com/JLRoper/agent-worktree-gui/commit/0b9fab7ed8112c9b4b50e8568effa3b64ec31969))
- Keep the pin star under the pointer when a turn is pinned ([`79ce8c1`](https://github.com/JLRoper/agent-worktree-gui/commit/79ce8c19e9dac70b05ebaa4ecf1b7ea433819994))
- Put Send reply inside the reply box, bottom left ([`72b2edc`](https://github.com/JLRoper/agent-worktree-gui/commit/72b2edcf273bd04a6abd66bcf43a88c3addbe785))
- Lift Send reply off the input's bottom border ([`c2b3c69`](https://github.com/JLRoper/agent-worktree-gui/commit/c2b3c6964359bc5d9a26196221deee4ade9b36c2))
- Rename a session from its row ([`ba676a0`](https://github.com/JLRoper/agent-worktree-gui/commit/ba676a0023fee71bcb7a7a623ad64dd6353b5737))
- Double every accordion chevron ([`03e9dc7`](https://github.com/JLRoper/agent-worktree-gui/commit/03e9dc76f3e7da931ad64d4ee36ba2d59fcb7f20))
- Give the merge-state accordion a heading of its own ([`c9018b1`](https://github.com/JLRoper/agent-worktree-gui/commit/c9018b189ac6a86257c61ac1a2823a086c3370d6))
- Flash what moved when the board reorders itself ([`58e44dd`](https://github.com/JLRoper/agent-worktree-gui/commit/58e44dd3a45ff834863b789d756f94569d3ab44e))
- Re-rank the folders in real time, and check them every 5s when they are closed ([`61be090`](https://github.com/JLRoper/agent-worktree-gui/commit/61be09079aca8b4b6a772a3b603ec63538e92689))
- Stop the periodic row repaint from wiping a reply being typed ([`0f7ffaf`](https://github.com/JLRoper/agent-worktree-gui/commit/0f7ffaf4f78a20cf62343b450d26451e813522a1))
- Flash rows and projects that move during a rebuild, not just an in-place sort ([`2bf7ce4`](https://github.com/JLRoper/agent-worktree-gui/commit/2bf7ce4418f1c7bad9748c4afadd4552188c66a4))
- Keep an open console's scroll when its project is folded and unfolded ([`3b0e4f3`](https://github.com/JLRoper/agent-worktree-gui/commit/3b0e4f36463b117a42850daef480cee3e892c059))
- Make the project flash visible: light the title row too ([`efb72b5`](https://github.com/JLRoper/agent-worktree-gui/commit/efb72b55e7cbf1e47e2a556aa4fdbe047feca2a2))
- Freeze only the open projects, not the whole folder ([`b458e5b`](https://github.com/JLRoper/agent-worktree-gui/commit/b458e5b219795add514ae7ed5c8723f67e0acee4))
- Flash only what moves up, not what gets pushed down ([`d5d1927`](https://github.com/JLRoper/agent-worktree-gui/commit/d5d192753c657c0bbb2ce1dac11a7aaf62fc3a0b))
- Fill the next-read ring instead of draining it, and make it a one-row refresh ([`ff98366`](https://github.com/JLRoper/agent-worktree-gui/commit/ff983664c6780412581d49b2f459c8d342581b0e))
- Tell password managers to leave the panel's inputs alone ([`b05458f`](https://github.com/JLRoper/agent-worktree-gui/commit/b05458f764a0ccabcd90d92df0e995bae1b69c5d))
- Put the expand/exit control to the right of the rename button ([`5ac6264`](https://github.com/JLRoper/agent-worktree-gui/commit/5ac626498fe044871561392b562c8a442ba97645))
- Keep the caret in the reply box after sending ([`22b51e2`](https://github.com/JLRoper/agent-worktree-gui/commit/22b51e27aa5151d4f9cd4d63e5a865ac3d01e7df))
- Enter in the New agent prompt spawns ([`35863ef`](https://github.com/JLRoper/agent-worktree-gui/commit/35863efa675139638814e444b4a219d1c883d20d))
- Shift+Enter inserts a newline in the message boxes ([`fff7a3c`](https://github.com/JLRoper/agent-worktree-gui/commit/fff7a3c39600e3fe4f69b0be44ae755dc8e5ef37))
- Make Collapse all fold the New agent and Unattached agents cards ([`8393e64`](https://github.com/JLRoper/agent-worktree-gui/commit/8393e6409f2619a7dd3c8816980971b35039561b))
- Hold the row you clicked still while its accordion opens ([`ac0c994`](https://github.com/JLRoper/agent-worktree-gui/commit/ac0c994c98be39b7d6618307412b17a2776faf8e))
- Let a pinned turn open and close on its own ([`f3809ba`](https://github.com/JLRoper/agent-worktree-gui/commit/f3809ba4646315fd1b702352cab48e657b402525))
- Make URLs in agent output clickable, opened by the panel ([`79f1290`](https://github.com/JLRoper/agent-worktree-gui/commit/79f12901abf293ae6688543889db857b41f5bb31))
- Show what each tool actually did in the agent console ([`89504c6`](https://github.com/JLRoper/agent-worktree-gui/commit/89504c6527432bbbb58b96c18b070f655d48e91a))
- Up/Down in a reply box walk the thread's previous prompts ([`328ed8a`](https://github.com/JLRoper/agent-worktree-gui/commit/328ed8aca403e2c1fab2172645994c70621b5be4))
- Make ✕ the rightmost of the agent row's controls ([`a7968de`](https://github.com/JLRoper/agent-worktree-gui/commit/a7968deb7f992632aeb8770809c5aff940e60477))
- Move Cancel turn into the reply box, right of Send reply ([`0955faf`](https://github.com/JLRoper/agent-worktree-gui/commit/0955fafb752e8338d11ea0f370a6258ac97c54b6))
- Stop the pin star flickering while a turn runs ([`e786f2f`](https://github.com/JLRoper/agent-worktree-gui/commit/e786f2fad6e844af029b7285ae502474a3e8549f))
- Queue a reply while a turn is still running ([`572ebb1`](https://github.com/JLRoper/agent-worktree-gui/commit/572ebb11c8b0eff65f01186f70d9895f4b3f5e00))
- Enter queues while a turn runs, and queued replies say what and how long ([`1840e20`](https://github.com/JLRoper/agent-worktree-gui/commit/1840e20d41ab08ac4e2e3168428754ad173a9ffd))
- Draw queued replies as ghost turns, and show which build is running ([`af92118`](https://github.com/JLRoper/agent-worktree-gui/commit/af92118ace738cbeac870a59375769d4be8b0220))
- Record what the Runs API actually does, probed against a live gateway ([`7eba1fd`](https://github.com/JLRoper/agent-worktree-gui/commit/7eba1fd65005431fe0ad44eb3384cafd8c72a116))
- Run agents through the gateway's Runs API, and let a reply steer the live turn ([`65cc079`](https://github.com/JLRoper/agent-worktree-gui/commit/65cc079f5dc8da26f5c72cf4a716cca570cc1d38))
- Answer a run's approval from its card ([`74a095e`](https://github.com/JLRoper/agent-worktree-gui/commit/74a095edb5e82a405ef98da704613f604fb1934c))
- Put the approval prompt under the turn's own output, and collapse it once answered ([`f13049e`](https://github.com/JLRoper/agent-worktree-gui/commit/f13049e941de1eee3ac39e130f1701f8452cbd9b))
- Make steering the primary reply action while a turn runs ([`ade06bd`](https://github.com/JLRoper/agent-worktree-gui/commit/ade06bd806b7b798b1b4f253e2e192cb8670aebc))
- Make the run's approval reach the card, and stop dropping a late steer ([`0705e5f`](https://github.com/JLRoper/agent-worktree-gui/commit/0705e5f2fdb0dbcdd9ebe0646d23bb6e5d5d6222))
- Mark the approval-transport doc superseded, with the exact retirement commands ([`cc54f34`](https://github.com/JLRoper/agent-worktree-gui/commit/cc54f340e8925c7f4eb5e444e458d9952aa6a005))
- Drop the embedded repo accidentally staged with the doc commit ([`9139624`](https://github.com/JLRoper/agent-worktree-gui/commit/91396249bd995db59f6e90db0e3dd83409e91830))
- Record the gated-first-call cwd defect with its reproduction ([`5e791ac`](https://github.com/JLRoper/agent-worktree-gui/commit/5e791ac9a4c419507ca6079b6bd0423ec975df75))
- Set the run's cwd for the agent's context too, not just for its tools ([`065a3b0`](https://github.com/JLRoper/agent-worktree-gui/commit/065a3b0f268de14068b0bcb912b5984633e9218d))
- Describe the runs transport in the docs, and stop advertising knobs it cannot honour ([`f95a0b3`](https://github.com/JLRoper/agent-worktree-gui/commit/f95a0b3fa9488aa37dc12915cfa955d8ca50875c))
- Walk the New-agent prompt history with Up/Down, and clear it once it spawns ([`f84c904`](https://github.com/JLRoper/agent-worktree-gui/commit/f84c9048390589b89a81a0f7d70e9519892c8c0b))
- Let the prompt line fold a turn as well as unfold it ([`8f1e16a`](https://github.com/JLRoper/agent-worktree-gui/commit/8f1e16aca87047f19b41cb4122e1ef09ef546bc6))
- Show an approval the moment it is asked, not 20 seconds later ([`02712b4`](https://github.com/JLRoper/agent-worktree-gui/commit/02712b4da65d98291187179462f165c60958738f))
- Put a live clock on the tool call that is still running ([`1eb139b`](https://github.com/JLRoper/agent-worktree-gui/commit/1eb139b437a9d43f664d7a6aac3ac859100f48f5))
- Stop printing "exit 0" for something that never exited ([`1b3bb62`](https://github.com/JLRoper/agent-worktree-gui/commit/1b3bb62edd3a938ac9ea8b977b1c043dcfaea8a7))
- List the files an agent produced, with a button that opens or copies them ([`fe28aae`](https://github.com/JLRoper/agent-worktree-gui/commit/fe28aae02a54f031df79d8f2619fab87b3f0288f))
- Land on the agent a spawn just created, caret in its reply box ([`74b3eba`](https://github.com/JLRoper/agent-worktree-gui/commit/74b3eba3d8ef4907775fef570d0f8859d5a33ed8))
- Draw a tool result as text, and say when the gateway cut it ([`f71cbf7`](https://github.com/JLRoper/agent-worktree-gui/commit/f71cbf7ab2656329f7bcfe63317d3a0062dab7de))
- Drop an approval box once its turn is over ([`be74b46`](https://github.com/JLRoper/agent-worktree-gui/commit/be74b465f519e707b5a7ed4ba0f8c03bb671f80f))
- Stop the background sweeps from making the panel feel hung ([`e7235e5`](https://github.com/JLRoper/agent-worktree-gui/commit/e7235e58d0d0175926948ad7f1c0c9a0d1c7eae6))
- Make the deliverables list say what it is: name, copy, delete — files and URLs together ([`ff919b0`](https://github.com/JLRoper/agent-worktree-gui/commit/ff919b0a36cb04f7350ca0b1e5c1a4af0c161947))
- Let a worktree be removed from its row, with the files recoverable ([`743b072`](https://github.com/JLRoper/agent-worktree-gui/commit/743b072120e0dc16125c3dc74bed9d30a491091e))
- Keep a parked approval visible when its worktree row is collapsed ([`cc8df62`](https://github.com/JLRoper/agent-worktree-gui/commit/cc8df621ccf0ba588d6b1e3d86ab0c1436c401a5))
- Make the gateway's approval window a setting in the panel ([`ff25387`](https://github.com/JLRoper/agent-worktree-gui/commit/ff25387dddf49bafd97633d1d08d096a68126497))
- Let a row bring back a session the board has no card for ([`3ee4ca2`](https://github.com/JLRoper/agent-worktree-gui/commit/3ee4ca293dda5afdf7a1120012e8778c86563227))
- Draw the turn's usage above the reply box ([`622c5d2`](https://github.com/JLRoper/agent-worktree-gui/commit/622c5d28c404c821c1251fca8313c93f00c472b1))
- Pick the run's model from the gateway's own list ([`58a240e`](https://github.com/JLRoper/agent-worktree-gui/commit/58a240ec236cce0ae79f1bb7851867cede1aef53))
- Make the CLI's session-list length a setting, and say what the store really holds ([`3297e77`](https://github.com/JLRoper/agent-worktree-gui/commit/3297e77c27a0606a6657907f4ed7d29dbc203917))
- Put the usage strip on the footer line, to the right of the outcome ([`0410cd6`](https://github.com/JLRoper/agent-worktree-gui/commit/0410cd65a2471228bfbda3a533560da4ca45a708))
- Say plainly when a settings save was rejected, and keep what was typed ([`aae6870`](https://github.com/JLRoper/agent-worktree-gui/commit/aae687023c89b7833f7508c69062b845b91c0bb0))
- Only adopt the files a turn could have written ([`91def43`](https://github.com/JLRoper/agent-worktree-gui/commit/91def43b6875616cc9da217f92c953e28b38321e))
- Call a failed turn EXITED on its pill, and keep NOT-RUNNING for the rest ([`823efc4`](https://github.com/JLRoper/agent-worktree-gui/commit/823efc4cede8c8f872d2a1ddb78fd6a0b9b3ed1f))
- Scroll the New-agent card clear of the sticky top bar ([`3be1f24`](https://github.com/JLRoper/agent-worktree-gui/commit/3be1f2450ebcfc58b03bad5b8b56bfcc877f8598))
- Lead each tool call with its emoji, the way the CLI prints one ([`ffe592c`](https://github.com/JLRoper/agent-worktree-gui/commit/ffe592cd7ca45d32e72b51605e921f1bc7e352e1))
- Give every panel request a deadline, and recover a spawn whose reply was lost ([`44bf9f4`](https://github.com/JLRoper/agent-worktree-gui/commit/44bf9f42a81cd723dca4aea46485890dee9924b9))
- Read the usage strip out of the store, so it stops being empty ([`9ef8709`](https://github.com/JLRoper/agent-worktree-gui/commit/9ef8709d8f3e7526905423fa55ce87dd81d61395))
- Draw the context meter with a partial block instead of a dotted hatch ([`bb368b9`](https://github.com/JLRoper/agent-worktree-gui/commit/bb368b96a2d2ae8a5a484169e77b07186deb76e1))
- Bind Ctrl+[ and Ctrl+] to collapse and expand the whole board ([`1e6eb8a`](https://github.com/JLRoper/agent-worktree-gui/commit/1e6eb8ae08c32d38a1917f76d3beb2c0a02c6f2b))
- Show the compaction count on the usage strip ([`d0848b3`](https://github.com/JLRoper/agent-worktree-gui/commit/d0848b3e57f5ae3ad8bdf2c0872f440c5aed1fb5))
- Paste or drop a document into a prompt and hand the agent its path ([`d3af9cd`](https://github.com/JLRoper/agent-worktree-gui/commit/d3af9cdd94a990a559dadbc0a32777bad2d1cd28))
- Lead a session row with its revive button, in the status column ([`3def20f`](https://github.com/JLRoper/agent-worktree-gui/commit/3def20fd680251f0b46a3b37ac62d9ab63fad523))
- Make the console resizable, and show pasted documents as chips ([`3f01a0a`](https://github.com/JLRoper/agent-worktree-gui/commit/3f01a0aa32480cc14af61f9eba4838841f2d6995))
- Drop the sessions heading, and put the last-used time beside revive ([`56298a3`](https://github.com/JLRoper/agent-worktree-gui/commit/56298a3de792b60b15578edffc9dd13f7c3d7a4c))
- Flash grey when a refresh finds nothing, and sort closed rows around an open one ([`c493d1f`](https://github.com/JLRoper/agent-worktree-gui/commit/c493d1f415189ada67a2cd63fa60bcf107dfc410))
- Collapse all the way down to the turns ([`52c31b9`](https://github.com/JLRoper/agent-worktree-gui/commit/52c31b9a4d5b77515a1b06596d1478bd2b464599))
- Link attachments to their file, and list them with the turn they went to ([`337edb5`](https://github.com/JLRoper/agent-worktree-gui/commit/337edb566568110923599929417a991c17dbf9da))
- Make a revivable session row look like an agent head, one level down ([`72c3bd5`](https://github.com/JLRoper/agent-worktree-gui/commit/72c3bd5b6bcea0325f69d5e10f4f1ebf80046d8b))
- Stop a bookkeeping total from counting as an agent moving ([`e6447ab`](https://github.com/JLRoper/agent-worktree-gui/commit/e6447ab9494e1f4505d525ce71399119688d1b48))
- Offer the one-click fix when a spawn refuses an unborn HEAD ([`39a1165`](https://github.com/JLRoper/agent-worktree-gui/commit/39a1165b444f2eca10d94d7c4cd9e24182524b04))
- Delete a worktree's row even when its folder is already gone ([`0b35ca2`](https://github.com/JLRoper/agent-worktree-gui/commit/0b35ca2ad2937c9b85bfd5474d9eeddbd795f3ca))
- Make a fire-and-forget delete look like it registered, and wait for the scan ([`9bb542f`](https://github.com/JLRoper/agent-worktree-gui/commit/9bb542fa22499079d2f38d466d3bb30d53e587cc))
- Stop the main row pulsing for work that happened in a worktree below it ([`dc73041`](https://github.com/JLRoper/agent-worktree-gui/commit/dc73041540f93ec6ff73e8604ca6062a7e9a98e4))
- Scroll to the spawn card when the play button is clicked, not back to the row ([`aa5b97a`](https://github.com/JLRoper/agent-worktree-gui/commit/aa5b97a84d705618a7ffba067d8687f40d3036e2))
- Hold an open project's place through a rebuild, and its folder's place too ([`df75c1a`](https://github.com/JLRoper/agent-worktree-gui/commit/df75c1ab79750c779dbf5554faaeaa4f082f7dc5))
- Give a running turn the same stats strip as a settled one ([`4b7730a`](https://github.com/JLRoper/agent-worktree-gui/commit/4b7730a2d8353c56b7cf2d85456dce77e83656d2))
- Put a revivable session's last-used time next to its revive button ([`1acc4b1`](https://github.com/JLRoper/agent-worktree-gui/commit/1acc4b199541baf3661b658cf5c38e37879d657a))
- Make the board's reorder cadence a setting ([`c1fb31e`](https://github.com/JLRoper/agent-worktree-gui/commit/c1fb31eb3e5bba69038a17b43a89e3faf24e4232))
- Offer the one-click first commit where the reader is actually blocked ([`2069658`](https://github.com/JLRoper/agent-worktree-gui/commit/2069658d66e9798b29d33b85fbf9d7ddb4afb44b))
- Make the project's panel-agent chip violet in both states ([`afc45ca`](https://github.com/JLRoper/agent-worktree-gui/commit/afc45caa8a6cdc09d608e66ca689b00ff66bc9fe))
- Make the panel-agent chip a lighter purple than the live chip ([`ec1e676`](https://github.com/JLRoper/agent-worktree-gui/commit/ec1e676ad5902b7444366f58a822def0a59d7cfe))
- Give the purple chips one job each ([`3bbce77`](https://github.com/JLRoper/agent-worktree-gui/commit/3bbce77950f8be13dfca89b6c6066c02fa676710))
- Make a minimized turn two lines: the request, then what it is doing or concluded ([`15408cd`](https://github.com/JLRoper/agent-worktree-gui/commit/15408cdc0d17e75c9ca74a24e414506f594a6ffc))
- Say "hermes" on the row chip, and explain it in the tooltip ([`d08fc98`](https://github.com/JLRoper/agent-worktree-gui/commit/d08fc9836836a74b48c045470bee9c04d40bd203))
- Give the project's panel chip the running count the row badge has ([`14088ea`](https://github.com/JLRoper/agent-worktree-gui/commit/14088ea62d6f7dc674e968ee4eec1f0c3e368352))
- Split the project's agent counts: light panels, dark hermes ([`897ff7d`](https://github.com/JLRoper/agent-worktree-gui/commit/897ff7d62617305ac9dc039e156e74ac48fcc2c9))
- Let the panels chip jump to the agent that is running ([`e8bc948`](https://github.com/JLRoper/agent-worktree-gui/commit/e8bc9488476cd79769885534eb6e5bf6f253b32f))
- Only exclude sessions the panel actually ran from hermes evidence ([`93dc160`](https://github.com/JLRoper/agent-worktree-gui/commit/93dc160e8c761685d84096e2539144b35769a0fc))
- List the external sessions' titles under the hermes chip's tooltip ([`90fda48`](https://github.com/JLRoper/agent-worktree-gui/commit/90fda48dfdce268015280f56229af5d248729528))
- Make the quiet panel chip a link too, to the project's top agent ([`e232363`](https://github.com/JLRoper/agent-worktree-gui/commit/e232363db61ff498d7c14ded232987fde38098c9))
- Put the agents above the merge state and liveness evidence in a worktree's detail ([`b3c3b75`](https://github.com/JLRoper/agent-worktree-gui/commit/b3c3b75dbb3590be55577db14b37f28d06c63794))
- Give the board a tree rail so a worktree row reads as a child of its project ([`4afc4fe`](https://github.com/JLRoper/agent-worktree-gui/commit/4afc4fec2b517cc1c825020cdd4d859c4f65cdf9))
- Keep the run's bookkeeping out of the console ([`4ee65d6`](https://github.com/JLRoper/agent-worktree-gui/commit/4ee65d64d051f93e1e101e29bf5c161cbdb5ca67))
- Let a minimized agent card be expanded by clicking anywhere on it ([`aa4586e`](https://github.com/JLRoper/agent-worktree-gui/commit/aa4586ed97e3526f3ff15a3866326c2d3907da3e))
- Close the last agent card with a line instead of letting it fade out ([`d8aa3c6`](https://github.com/JLRoper/agent-worktree-gui/commit/d8aa3c63609b76614b9e44050dd89ab09d3778e7))
- Move the agents section rule below the list instead of above it ([`c3e7e4e`](https://github.com/JLRoper/agent-worktree-gui/commit/c3e7e4e9433774a869b5946b518521d0dc79b6c3))
- Stop rows reordering when a refresh found nothing ([`6a16ec1`](https://github.com/JLRoper/agent-worktree-gui/commit/6a16ec1422ebd4f4c919f44521a875d47cbcddef))
- Drop the "Agents n" heading and pull the cards up under their row ([`c13954a`](https://github.com/JLRoper/agent-worktree-gui/commit/c13954ab5a742c6ed627d4f1754ca6676b2fc24a))
- Show a card's session name instead of its cwd, and move the run id to the end ([`e83fce2`](https://github.com/JLRoper/agent-worktree-gui/commit/e83fce2ff5d6b86e33069fb7c5e217e687116660))
- Put the usage readout under the reply box, not above it ([`1b837f2`](https://github.com/JLRoper/agent-worktree-gui/commit/1b837f2f91589c62de8c7dae9435c8eaea52a398))
- Set the card's session name like the revive row: bold, with its age beside it ([`5f54622`](https://github.com/JLRoper/agent-worktree-gui/commit/5f5462288353f8fc35fd17418be821f04483ec73))
- Move the New agent explanations into their tooltips ([`7b25988`](https://github.com/JLRoper/agent-worktree-gui/commit/7b259889045694a7bb75157d68c0166261092a91))
- Remove the Preview request button and its command box from New agent ([`11b42cf`](https://github.com/JLRoper/agent-worktree-gui/commit/11b42cf8e5f44a6edad5d650b6555569ebea2c4d))
- Collapse the empty message lines at the bottom of New agent ([`0ea471f`](https://github.com/JLRoper/agent-worktree-gui/commit/0ea471fa963ec2856616cb13131a702ad91966ed))
- Make a worktree row give up its name and branch, and nothing else ([`6cf4684`](https://github.com/JLRoper/agent-worktree-gui/commit/6cf4684bc12f3f5b334d15212f9356ec7c0c06c8))
- Invert the spawn form's worktree switch: "create workspace", ticked by default ([`e733f2e`](https://github.com/JLRoper/agent-worktree-gui/commit/e733f2e9a6610e7b55e926bf1334f7a963c64685))
- Drop the duplicate running clock, and put the usage strip under the box with the model first ([`0747c26`](https://github.com/JLRoper/agent-worktree-gui/commit/0747c26407ff82836c92c6e550072e05475e693c))
- Give the console its own size and weight, and stop styling what the human typed with them ([`8f85c6c`](https://github.com/JLRoper/agent-worktree-gui/commit/8f85c6ca0c42f018d351295fbe8f9cc84bf218e5))
- Put Cancel before Delete in the destructive confirmations ([`8ff2455`](https://github.com/JLRoper/agent-worktree-gui/commit/8ff245561850ac3c76a6608d424afa49ff8e4dcb))
- Make the worktree table fit its card, so the revive row's session id is not cut off ([`89ea122`](https://github.com/JLRoper/agent-worktree-gui/commit/89ea122aad5ec881646c4f98041da3b311613e0f))
- Close the gap under the reply box and the usage strip ([`b571661`](https://github.com/JLRoper/agent-worktree-gui/commit/b57166103a2d34cd423b1e7e0a08f015672eb5c3))
- Hang the turns off a rail under the card's title ([`4b4a303`](https://github.com/JLRoper/agent-worktree-gui/commit/4b4a3039185bcef29038d5f6cce368d3eee3925b))
- Put half the space back under the usage strip ([`fa5bd22`](https://github.com/JLRoper/agent-worktree-gui/commit/fa5bd22ceeefd9392de187c586fb11349899fe73))
- Lead the worktree block with merge state and liveness again, folded to two strips ([`5e68d09`](https://github.com/JLRoper/agent-worktree-gui/commit/5e68d0913c36d0873e680f2efb48fa6094b56741))
- Use a double-down arrow for the compaction count ([`71f13cb`](https://github.com/JLRoper/agent-worktree-gui/commit/71f13cb9b4308188f0f83b72f8a35d979a86e6b1))
- Give merge state a real list, and drop the summary into it when it opens ([`ca231b8`](https://github.com/JLRoper/agent-worktree-gui/commit/ca231b8d412257808dc7943be4b05dfe1ecd4b5f))
- Offer a retry only where retrying is honest ([`5f747c0`](https://github.com/JLRoper/agent-worktree-gui/commit/5f747c032d0babe3f7e4c34554d76b0efe6d0472))
- Add a Grey flash switch to Settings ([`ebff2df`](https://github.com/JLRoper/agent-worktree-gui/commit/ebff2dfb613f02a3ad8a32137328f8c6a6430ed1))
- Ctrl+wheel over a console resizes its text, like a terminal ([`6cef648`](https://github.com/JLRoper/agent-worktree-gui/commit/6cef648a57009619256fd622e2e0f7c71b901f5b))
- Keep the delete confirmation's buttons inside the card ([`38fc2f0`](https://github.com/JLRoper/agent-worktree-gui/commit/38fc2f0eeb8d053ab07314f89ee94d812dd5e953))
- Block the page zoom while Ctrl+wheel is resizing a console ([`d178362`](https://github.com/JLRoper/agent-worktree-gui/commit/d178362ffd38654a803bf572927a71a1b2bee047))
- Add Hot Agent: a rotation through the agents waiting on you ([`a26759a`](https://github.com/JLRoper/agent-worktree-gui/commit/a26759a29043535a271adb856358e075432dc80b))
- Flash the whole hot card amber, not just its reply box ([`ae2d2da`](https://github.com/JLRoper/agent-worktree-gui/commit/ae2d2da5f371bf4e0af7fa2c12141b16a20f9829))
- Keep the turn's request on its title line when the turn is open ([`7f046d6`](https://github.com/JLRoper/agent-worktree-gui/commit/7f046d680d8ba6d301767a7ef0d9dd1ff1cadb88))
- Drop the open-idle chip, and make the hermes chip read like the panel one ([`a9c3593`](https://github.com/JLRoper/agent-worktree-gui/commit/a9c3593ada9e78104d2e0c556f1829be3aefc5b1))
- Move the page-zoom control from the top bar into Settings ([`c491fdd`](https://github.com/JLRoper/agent-worktree-gui/commit/c491fdd35f6ce68eebc925523d73794fc61a4f22))
- Put Spawn agent on the left of its row, and the project picker beside "start in" ([`d4c1162`](https://github.com/JLRoper/agent-worktree-gui/commit/d4c1162e0aba8e26d4b4d4764d4fecb7e0b89729))
- Make Hot Agent open the path it needs after Collapse all ([`d9c7261`](https://github.com/JLRoper/agent-worktree-gui/commit/d9c7261bfa9723f1ecc9d59d66b12b888bfd6146))
- Answer a revive 409 by showing the card that already exists ([`a266d7a`](https://github.com/JLRoper/agent-worktree-gui/commit/a266d7add12357041daefd3617400440b51f731b))
- Translate the gateway's 409 permission_denied into advice ([`88e5039`](https://github.com/JLRoper/agent-worktree-gui/commit/88e5039dbbbbd0989c08c2b68425bb788f1cf268))
- Add a Panel contrast slider to Settings ([`c7c7149`](https://github.com/JLRoper/agent-worktree-gui/commit/c7c7149d7e875e837a4568543a2f1333b859acd1))
- Show a run's subagents under its card ([`e9fe376`](https://github.com/JLRoper/agent-worktree-gui/commit/e9fe376b569aa2acb4f0741e9954cd1ded905718))
- Give the session panel its own layer in the contrast scale ([`4a7ebf1`](https://github.com/JLRoper/agent-worktree-gui/commit/4a7ebf15931de63abe3f81161d5b43f8e048e650))
- Report subagent status from the store, because the stream cannot ([`38efb61`](https://github.com/JLRoper/agent-worktree-gui/commit/38efb61c87a7551e9f21355cc3582dacc21727e3))
- Put the subagent strip under the console of the turn that spawned them ([`b1d58d2`](https://github.com/JLRoper/agent-worktree-gui/commit/b1d58d2f2a2f2ee1cd17ec5df041e3e4aed88f65))
- Hand a missed steer back as a draft instead of starting a turn ([`1a1f89d`](https://github.com/JLRoper/agent-worktree-gui/commit/1a1f89d416bfb0d2a530194b5e86722589da55ee))
- Drop the leading -- from the yolo chip ([`d19c801`](https://github.com/JLRoper/agent-worktree-gui/commit/d19c8019878497682a516521bea44606a3067ea7))
- Give the worktree chart the same buffer on the right as on the left ([`ac5a6b9`](https://github.com/JLRoper/agent-worktree-gui/commit/ac5a6b94e4ffe9046dd37a57d537dcdc12b6928b))
- Put the last-used counter next to the state pill ([`46b7b4f`](https://github.com/JLRoper/agent-worktree-gui/commit/46b7b4f8134fb805e55ae9b327c336f20dfaa633))
- Keep RUNNING while subagents are out, and let a subagent line open its console ([`fea3155`](https://github.com/JLRoper/agent-worktree-gui/commit/fea315557c05e938f8311676024f6c3eae1a3a20))
- Keep finished subagents on the card, greyed and collapsible ([`a2f0150`](https://github.com/JLRoper/agent-worktree-gui/commit/a2f015063d7ac269e319d5c9f0be9fcad14d0c90))
- Let a session's name reach a card created here ([`9b64a71`](https://github.com/JLRoper/agent-worktree-gui/commit/9b64a71d2c42f6571a0a4cf91ee99c9be0701960))
- Keep every console at its newest line unless the reader moves it ([`95ce679`](https://github.com/JLRoper/agent-worktree-gui/commit/95ce679ded1a9b20df469b3eb12d06be7452d8b7))
- Show what an agent thought, per session, with a default in Settings ([`d09f27a`](https://github.com/JLRoper/agent-worktree-gui/commit/d09f27ae853c5fe9e8a85a8628dcc924c0d89500))
- Condense a run of tool calls into one row per tool ([`f795057`](https://github.com/JLRoper/agent-worktree-gui/commit/f7950579c684e74f2f07a4416ef4d0e9658db32c))
- Add a reasoning button: the live reasoning, as Hermes' own show_reasoning does ([`3293b8f`](https://github.com/JLRoper/agent-worktree-gui/commit/3293b8f80082d6bad8be8565817d32ebfa576bbf))
- Make a tool tally open that tool's calls, not just everything ([`e5ba457`](https://github.com/JLRoper/agent-worktree-gui/commit/e5ba457c2b0872fcc9be0e3d064caec8a452d063))
- Fold the live reasoning into the thinking block ([`9dfca21`](https://github.com/JLRoper/agent-worktree-gui/commit/9dfca219b5274ca134b454dee31a25a6e0b0ff7c))
- Keep a subagent tally with the turn that delegated it ([`502c2f0`](https://github.com/JLRoper/agent-worktree-gui/commit/502c2f03f7b37b7c144eb15ee0c8d16ebccfd1f5))
- A worktree's play button also selects its project ([`4da0c75`](https://github.com/JLRoper/agent-worktree-gui/commit/4da0c754ec575e68031ec467d59c3193063aa10c))
- Make sure a parent gets its subagents' results, and watch the children while they run ([`bf14579`](https://github.com/JLRoper/agent-worktree-gui/commit/bf1457993813dea4df14369ff9606d6f6bc25fa7))
- Say which subagents produced a turn, and collect each turn only once ([`b060b18`](https://github.com/JLRoper/agent-worktree-gui/commit/b060b18a9bb3a4de72fe2f70997683b3f0579c2e))
- Make the thinking block follow its own newest line ([`7ae0e64`](https://github.com/JLRoper/agent-worktree-gui/commit/7ae0e64e0e80501b1baca290b19b8be676f6b917))
- Give a subagent's console the same condensing, and unwrap its tool results ([`37a0e4a`](https://github.com/JLRoper/agent-worktree-gui/commit/37a0e4a4c9e44b186e0f030d1032ceecbd5fe7ff))
- Let a card pick its model, and keep the console still while it runs ([`686bac4`](https://github.com/JLRoper/agent-worktree-gui/commit/686bac49a5312242a935760ed8fa820a437f70e3))
- Put the context window on the card, and let the reader set the ceiling it measures against ([`826d7f0`](https://github.com/JLRoper/agent-worktree-gui/commit/826d7f02132abe12153b10f2f53b9091ee23512f))
- Say what a running subagent is doing, on its folded row ([`6da1c0e`](https://github.com/JLRoper/agent-worktree-gui/commit/6da1c0e3da71058788fffed9cd9a4e583eb19c10))
- Walk only the reader's own prompts up from a reply box ([`092a633`](https://github.com/JLRoper/agent-worktree-gui/commit/092a633a6e73bd771977c155939320c26ac2dcda))
- Keep the thinking block and an open picker where the reader put them ([`fc74499`](https://github.com/JLRoper/agent-worktree-gui/commit/fc744994eaf9292edfaf671dfd4fbb22ff450fd7))
- Let an approval actually be clickable while its run keeps emitting events ([`2876cf4`](https://github.com/JLRoper/agent-worktree-gui/commit/2876cf46439e77d5301490d45df344d1cef5e381))
- Put a running subagent's clock beside its status, and float approvals bottom-right ([`b21975e`](https://github.com/JLRoper/agent-worktree-gui/commit/b21975e04a641ae4868eb65322d2f07ce0777ea9))
- Keep a worktree's agents on screen when the table re-ranks ([`a772d65`](https://github.com/JLRoper/agent-worktree-gui/commit/a772d65db955b4830e01da4849e5d4e26a86a328))
- Hold a reply for the subagents a thread still has out, and queue a steer the run refuses ([`6bd2b2d`](https://github.com/JLRoper/agent-worktree-gui/commit/6bd2b2d6ea0c3a73798ef6e2d49dced62737f902))
- Clear the reply box that is on the page after a send, not the one the send started with ([`f08624a`](https://github.com/JLRoper/agent-worktree-gui/commit/f08624ac80be070dd276ac8b32da99a559e6e4c0))
- Give the worktree and branch columns the room the life column was wasting ([`3d9f280`](https://github.com/JLRoper/agent-worktree-gui/commit/3d9f28003600f11683241dcf5d3fef3fb5deb874))
- Send the execution generation with an approval, so the gateway stops answering invalid_params ([`e2eb6fc`](https://github.com/JLRoper/agent-worktree-gui/commit/e2eb6fc7dff3dbc0e2e16cdbf33e4f0442ed1095))
- Count an agent parked on an approval as running ([`120d270`](https://github.com/JLRoper/agent-worktree-gui/commit/120d270bba74905bdba922bb65fca79b3f077308))
- Name the pending prompt, not just the generation, when answering an approval ([`34c901a`](https://github.com/JLRoper/agent-worktree-gui/commit/34c901a27b6996a146943ddb1f24c0788f05b13c))
- Read URLs from the console, not just prose, and give files and links a button each ([`15b203c`](https://github.com/JLRoper/agent-worktree-gui/commit/15b203c65a58f04ff590c7ebfe1bd09b2a5a602b))
- Make the context size a one-click ladder ([`92f735c`](https://github.com/JLRoper/agent-worktree-gui/commit/92f735cd4ff67ea2885f8bbfd32eb91b5cf36b1b))
- Settings: a scrolling body, grouped rows, and the prose behind tooltips ([`400da08`](https://github.com/JLRoper/agent-worktree-gui/commit/400da08f3d93240dd90ba3a1304a798bcee169ee))
- Add the OpenRouter endpoint and key to Settings ([`a83e459`](https://github.com/JLRoper/agent-worktree-gui/commit/a83e4596f50bfb702825d8d55848e9d4c5cc1788))
- Keep the model picker against the label it belongs to ([`c4427f0`](https://github.com/JLRoper/agent-worktree-gui/commit/c4427f0e54dbd0bda1de1bd1d4046ae91967ee62))
- Put the working directory in the prompt, because the Runs API has no cwd field ([`6e69bba`](https://github.com/JLRoper/agent-worktree-gui/commit/6e69bba86a8298b011d198edccc6534176fb3802))
- Give each project folder a search box in its header ([`b48fb3c`](https://github.com/JLRoper/agent-worktree-gui/commit/b48fb3c95a6a38864005b9c221e5c5b85236bec5))
- Say when an agent is in the project checkout rather than a worktree ([`7727263`](https://github.com/JLRoper/agent-worktree-gui/commit/77272635daa5615e627ff8247e70e4aac8485a98))
- Keep one row, one detail and one card per agent — and hold the reader's place across a rebuild ([`2a13dbe`](https://github.com/JLRoper/agent-worktree-gui/commit/2a13dbe42fccd3d0ea651498f9b2f7a72a8b8fa2))
- Hold the reader's place while cards above them grow — and a pin to choose the card ([`0499bb4`](https://github.com/JLRoper/agent-worktree-gui/commit/0499bb4940e715b9bf0f0a0636a3483801151603))
- Stop a repaint from pulling the page back to the caret, and end the spawn follow on any scroll ([`ebcee3d`](https://github.com/JLRoper/agent-worktree-gui/commit/ebcee3d02032596580e53b6c7d5447d773117ef3))
- Make the spawn jump deliberate in both directions, once each ([`f2138d5`](https://github.com/JLRoper/agent-worktree-gui/commit/f2138d5e8dc74b9d514b5f1efd0f7ff29803545a))
- Grow the reply box with its draft, a line at a time, above the buttons ([`da80b48`](https://github.com/JLRoper/agent-worktree-gui/commit/da80b484363c7953a8d6200c427583fd52050c39))
- Hold the composer still when a turn folds, and fold to a summary instead of a one-liner ([`4d5ca4d`](https://github.com/JLRoper/agent-worktree-gui/commit/4d5ca4d5e7fe135f752d6db8ea3c972b2249080b))
- Stop the board from following a promoted row - and keep the open detail on its row ([`92b317b`](https://github.com/JLRoper/agent-worktree-gui/commit/92b317b6df87b35744e8ee9b3142d4d791bcb451))
- Turn token counts in three significant digits: 636816 reads 636k tok ([`164aeab`](https://github.com/JLRoper/agent-worktree-gui/commit/164aeabdb750af86564069b6ecce251379e9e72f))
- Make every scrollbar part of the dark surface instead of the platform's white rail ([`06d459e`](https://github.com/JLRoper/agent-worktree-gui/commit/06d459e2ab16f6421fbe5f348cfb118bd1389437))
- Stop the five-minute full pass from starting every project at once ([`04516e3`](https://github.com/JLRoper/agent-worktree-gui/commit/04516e3ae5d1b6bc86590362675e3bbb1ff7a30e))
- One row, one detail: stop the duplicated MERGE STATE / LIVENESS block ([`ee7785a`](https://github.com/JLRoper/agent-worktree-gui/commit/ee7785a48b0a24929487a27360d215f9058bf283))
- Ctrl+click a project's title row to theme that project box ([`756a3e1`](https://github.com/JLRoper/agent-worktree-gui/commit/756a3e1fcc1580b033376fb0f89d5bd3deaacb83))
- A reset-colours button in Settings > Display ([`dd2224b`](https://github.com/JLRoper/agent-worktree-gui/commit/dd2224ba3021677cf6ca1dac6d27fe17d1fe89e7))
- Keep the usage readout copyable while it streams, and out of the buttons' highlight ([`73bf6e5`](https://github.com/JLRoper/agent-worktree-gui/commit/73bf6e5718226cae4cfe12ee5dfc368c3863b9f4))
- Rename the Hot Agent button to NOT-RUNNING ([`980fff4`](https://github.com/JLRoper/agent-worktree-gui/commit/980fff4520d46a9afe0228dc991c806b502e6d08))
- Hold a card's selection across a board repaint ([`8b904d8`](https://github.com/JLRoper/agent-worktree-gui/commit/8b904d830e5b5b229343014b39f07c5769db4d41))
- Let the pointer and the last touched card choose the anchor ([`f822076`](https://github.com/JLRoper/agent-worktree-gui/commit/f8220761ef082552189603b72a1342e8f4850fca))
- Two anchor signals, each with its own switch and window in Settings > Board ([`b577b82`](https://github.com/JLRoper/agent-worktree-gui/commit/b577b826b2e65a94f33ff13a2b1194346b57c555))
- Make the flash time a setting ([`d01ad9b`](https://github.com/JLRoper/agent-worktree-gui/commit/d01ad9b1310020be37ea1f280540a32e9f22b545))
- Hold the reader's selection through a card rebuild, by offsets not ranges ([`1fb04a2`](https://github.com/JLRoper/agent-worktree-gui/commit/1fb04a28d1ed0c760e23c1832aba5171bea34d58))
- A "to the newest line" chip on the console and on the thinking body ([`e25901a`](https://github.com/JLRoper/agent-worktree-gui/commit/e25901a92f93d1bf59bfe77d4c48fda39a78059a))
- Show the tool output the live stream never carried ([`936400e`](https://github.com/JLRoper/agent-worktree-gui/commit/936400e8bab6198f1abc2fcef0574205f53ecb1a))
- Make every flash obey the setting - and make a themed project flash at all ([`a6d8e63`](https://github.com/JLRoper/agent-worktree-gui/commit/a6d8e635dce25224c572decd740ecb7a55695690))
- Centre the "to the newest line" chip, and let Ctrl+wheel size the thinking text ([`4fb71b8`](https://github.com/JLRoper/agent-worktree-gui/commit/4fb71b87561f71fa6ae1df5f8045c328acb6967b))
- Discovery stops re-reading every repo with git ([`8bd7347`](https://github.com/JLRoper/agent-worktree-gui/commit/8bd7347649c17c8e095c121d7c6c74e5d33631d8))
- Anchor follows the click, and only one owner corrects a gesture ([`5626dd1`](https://github.com/JLRoper/agent-worktree-gui/commit/5626dd18e4889c42607610145a587e086a39fee2))
- Whatever the click landed on becomes the anchor, at once ([`7429b49`](https://github.com/JLRoper/agent-worktree-gui/commit/7429b49afd1f79f8790dd8ad2eb17db4dfe3360e))
- The tool condenser keeps the block you opened open ([`cca91ac`](https://github.com/JLRoper/agent-worktree-gui/commit/cca91ac584b4741563a8b40d76822244ac604352))
- Answer the agent's own questions on the card, not in the console ([`811ad47`](https://github.com/JLRoper/agent-worktree-gui/commit/811ad47f27f563f2c3d3155d0ce9f4298d16795c))
- An event about a worktree is a sign of life ([`a338986`](https://github.com/JLRoper/agent-worktree-gui/commit/a3389860d38566d969d13e4fd8614b5ca795f1c4))
- Refresh everything, or only the projects on screen ([`d6a2cb0`](https://github.com/JLRoper/agent-worktree-gui/commit/d6a2cb0d21a5d49781e68438bb3131dbe7425ce5))
- List the calls behind a "+ N commands" summary ([`af42366`](https://github.com/JLRoper/agent-worktree-gui/commit/af423663adf2676989e3970ee6f79a3fec033d73))
- A stopped card carries a one-click "continue" ([`24a5f37`](https://github.com/JLRoper/agent-worktree-gui/commit/24a5f377c2b2a5497c2508072bb5729555a6b4b6))
- A project flash is its edge and its header, not the whole panel ([`3d825a8`](https://github.com/JLRoper/agent-worktree-gui/commit/3d825a8b8dcda6893fcaecbcd91bee83a812541a))
- The worktree ▶ probes its stopped agents; a green + bar adds one ([`2e39e0e`](https://github.com/JLRoper/agent-worktree-gui/commit/2e39e0e22eea0a9b033c28affea6126d6f5ce7ec))
- A project flashes only while it is collapsed ([`6529187`](https://github.com/JLRoper/agent-worktree-gui/commit/6529187ce8a009dbd7cd83861fc19e52360e4a40))
- Tool output crosses the wire as text, not as JSON ([`58d46cb`](https://github.com/JLRoper/agent-worktree-gui/commit/58d46cbb26c42ffb10bf85787f9e10327c406b0b))
- Put the add-agent bar's green on a scale in Settings ([`e87024a`](https://github.com/JLRoper/agent-worktree-gui/commit/e87024acde66a23146fa21ca3db64dd01c20cc84))
- The not-running pill is the continue button ([`ea0d225`](https://github.com/JLRoper/agent-worktree-gui/commit/ea0d225e14791c4fc2daf33a6f50464582748c09))
- A minimized card says how its last turn ended ([`9ceab0d`](https://github.com/JLRoper/agent-worktree-gui/commit/9ceab0d6ddf7d47442a31a705afcd6563c68ea15))
- The + bar becomes a field in place; Enter starts the run from there ([`77be022`](https://github.com/JLRoper/agent-worktree-gui/commit/77be02230ee97af84d7e57376a29d365e40c2b70))
- Settings for the question box, and a centred column for it ([`df048b6`](https://github.com/JLRoper/agent-worktree-gui/commit/df048b630365ce380e5168ad4a797b3ef79ea72e))
- A subagent chip belongs to the turn that started it, not the card's first turn ([`9234669`](https://github.com/JLRoper/agent-worktree-gui/commit/9234669820e97003cb09dcbbcf1c475270725573))
- Stop the board's rebuilds from clamping the reader to the top ([`93d9c68`](https://github.com/JLRoper/agent-worktree-gui/commit/93d9c683268d474d9371526cb1519e12f204ca45))
- Document the board page: every control, chip and gesture ([`798011c`](https://github.com/JLRoper/agent-worktree-gui/commit/798011c254e9f740242758b32cbbbb4d118e2849))
- Document the Refresh setting: everything, or only on screen ([`0690f2a`](https://github.com/JLRoper/agent-worktree-gui/commit/0690f2a019b47a88c67137e8dcf3a50a68110d26))
- Document the controls the board gained since the guide was written ([`68d345d`](https://github.com/JLRoper/agent-worktree-gui/commit/68d345d1db221f82c05454a5df34ab64553c123b))
- Keep the caret through a project repaint ([`fd505ba`](https://github.com/JLRoper/agent-worktree-gui/commit/fd505bacf6e442c20fbfec144f16efa241f937e8))
- Give the question box the console's width, and make the width a setting ([`4b9634f`](https://github.com/JLRoper/agent-worktree-gui/commit/4b9634f29e2af107b5ca3740b39c97faa83a29a2))
- The add-agent bar's position is a setting ([`0607663`](https://github.com/JLRoper/agent-worktree-gui/commit/0607663b3dab7cd3fefe9e3f7d0069bb8cf799e7))
- A countdown bar on the question box ([`5943ada`](https://github.com/JLRoper/agent-worktree-gui/commit/5943adaf004018fa179c87c31069a6418e80a4f1))
- A re-rank must not end the sentence in the open row ([`f0b8719`](https://github.com/JLRoper/agent-worktree-gui/commit/f0b8719fe79cc18890d20a9a8c283ec4c8a57b37))
- Bracket every DOM move so a moving field keeps its caret ([`d01f513`](https://github.com/JLRoper/agent-worktree-gui/commit/d01f513279d6152652e1527d5693efe5d83d2403))
- Keep the delete confirmation under its own row ([`c87ab50`](https://github.com/JLRoper/agent-worktree-gui/commit/c87ab5008a50dfe3695e3875aa3e2a5275ae1c8c))
- Add an assistant panel: a sentry over the board, and one thread to talk to ([`e171411`](https://github.com/JLRoper/agent-worktree-gui/commit/e171411f4bbeb017ae0f90398ac203f38174ad97))
- Let the assistant cut worktrees and start workers ([`3847733`](https://github.com/JLRoper/agent-worktree-gui/commit/38477337640c1c28b003d7bf2bc5faeb7c993fa8))
- Put a live countdown and a draining bar on every watch deadline ([`92fa93e`](https://github.com/JLRoper/agent-worktree-gui/commit/92fa93e7fd825d8c638e3ad6bbfc36690954e82a))
- Wake the assistant at a watch's deadline, not just raise an alert ([`d53e024`](https://github.com/JLRoper/agent-worktree-gui/commit/d53e024ee6538c58a850e7274dac6ff0566be887))
- Notice a finished worker's leftover tree, and a delegated child that goes quiet ([`0262c6e`](https://github.com/JLRoper/agent-worktree-gui/commit/0262c6e696c4b8852718cba90943dd0da5d3b94c))
- Only uncommitted work counts as leftover work ([`6b8cf3a`](https://github.com/JLRoper/agent-worktree-gui/commit/6b8cf3a225ef71e09740dfd7dbbc3392a3fcd39c))
- Catch the same failure coming back turn after turn ([`ba0a1f8`](https://github.com/JLRoper/agent-worktree-gui/commit/ba0a1f8574dc264465c190f16fea01c406b067c2))
- Answer a worker's parked clarify question from the assistant panel ([`d9b4a7e`](https://github.com/JLRoper/agent-worktree-gui/commit/d9b4a7ee5bf332c4f94741a7cff1b059978a58fe))
- Resolve a SPAWN project name on the auto path ([`f69df55`](https://github.com/JLRoper/agent-worktree-gui/commit/f69df550506b126c22578dd7972e77c846784919))
- Let the assistant card fill the float when it is resized ([`65c5377`](https://github.com/JLRoper/agent-worktree-gui/commit/65c5377ce0f72057b719b199b2ea3a2bfe6f1528))
- Pin the assistant composer to the foot of the float ([`8620e6b`](https://github.com/JLRoper/agent-worktree-gui/commit/8620e6bfe40d863495ac5494f9dd2539439cb4bd))
- Supervise the sentry from the server, and resume a turn a restart cut in half ([`a52fb32`](https://github.com/JLRoper/agent-worktree-gui/commit/a52fb32456869905b81af8eeba90e5c86f1fb103))
- Add "Stabilize reordering": a list freezes while something in it is open ([`1f2d511`](https://github.com/JLRoper/agent-worktree-gui/commit/1f2d51166739c1e15e37cd805d5d98badfd8f7df))
- Give the assistant a working directory of its own, as a setting ([`6c08e9a`](https://github.com/JLRoper/agent-worktree-gui/commit/6c08e9a66469e45481d037c0c68359af7d2f4b6c))
- Let the assistant write its own standing rules ([`3c0aae5`](https://github.com/JLRoper/agent-worktree-gui/commit/3c0aae59d3470ffa2dd8776650e5b506dfcd2811))
- Stop blaming a worker for the reader's working copy ([`65b68d0`](https://github.com/JLRoper/agent-worktree-gui/commit/65b68d03467f6deaae70113f4a128aecb0c4b9a2))
- Delete the folder, not only git's record of it ([`84228e6`](https://github.com/JLRoper/agent-worktree-gui/commit/84228e61b3cbf7a57c872ea8e06a959f4a623d66))
- Drop a row that is no longer a worktree on the first discovery pass ([`d493461`](https://github.com/JLRoper/agent-worktree-gui/commit/d49346166eb676b8b9148da54e55100a4715e728))
- Name a worktree after the agent, not after the sentence that cut it ([`304d7aa`](https://github.com/JLRoper/agent-worktree-gui/commit/304d7aa93278f43469e5e604876c5c34aca1934e))
- Stagger the next-read rings across each cadence tier ([`e87e7de`](https://github.com/JLRoper/agent-worktree-gui/commit/e87e7de187aab7e1a68e031739edf65011faa5e3))
- Delete a merged, clean worktree without asking — and keep it deleted ([`384960c`](https://github.com/JLRoper/agent-worktree-gui/commit/384960c7bfcd704cdc7ac4db97e391a1a3ea15a7))
- Adopt a worktree only when one is actually on disk ([`fd5d166`](https://github.com/JLRoper/agent-worktree-gui/commit/fd5d166c09c5b2a9e524e2f39e8a5ba3cdd3f92b))
- Alert when a thread's latest turn ended interrupted ([`0f632a2`](https://github.com/JLRoper/agent-worktree-gui/commit/0f632a21fc23a224ea14c3f72c79189f956bad79))
- Keep a running turn's thinking block on its newest line through a project rebuild ([`d0f4414`](https://github.com/JLRoper/agent-worktree-gui/commit/d0f44146f82282c5cf72ca112ab54ee4979f8d52))
- Key the thinking block's open state to the turn, not to the stale node ([`1252c3d`](https://github.com/JLRoper/agent-worktree-gui/commit/1252c3d49b0c1cfdd5939e00ee6396619e14831b))
- Judge a thread's latest turn by its clock, not its trimmed counter ([`162f2c4`](https://github.com/JLRoper/agent-worktree-gui/commit/162f2c49317f450c5ea93e36f555b7ed67896df8))
- Ask the gateway what a restart cut off, and stop a dead turn's clocks ([`2f4b380`](https://github.com/JLRoper/agent-worktree-gui/commit/2f4b3803136a508fff8b052e201551dd9705d395))
- Keep the project's own checkout named after its folder ([`2735471`](https://github.com/JLRoper/agent-worktree-gui/commit/273547192c8694ce7eda7a1c8878b233d69d525f))
- Size the worktree table's columns from their cells, and let a reader drag an edge ([`cd6ebbd`](https://github.com/JLRoper/agent-worktree-gui/commit/cd6ebbdb72badd53a21259775cddce232a3c32d7))
- Land a branch from the UNMERGED chip: one press starts a MERGING agent ([`6d48a69`](https://github.com/JLRoper/agent-worktree-gui/commit/6d48a695d57cf9fefc852280792ca2b697f85670))
- A stored tool result is text in the console, and every call gets its own ([`99ea317`](https://github.com/JLRoper/agent-worktree-gui/commit/99ea3173b1280753f424ce839757bb67550ac8a0))
- Honour the review: one row per burst, a live store that settles, and text that is not thrown away ([`923f63a`](https://github.com/JLRoper/agent-worktree-gui/commit/923f63a921b1347032fcf0aeeb15fb0b960eb9ff))
- Wake the assistant with what the worker produced, not just that it stopped ([`5ca7fd2`](https://github.com/JLRoper/agent-worktree-gui/commit/5ca7fd2b86d79b4f001753ad7ac9325049897f33))
- Resolve a SPAWN IN name the panel renamed out from under it ([`bd1a99b`](https://github.com/JLRoper/agent-worktree-gui/commit/bd1a99bbf7f3fb3a842443a6e29fb1331899a6b9))
- Keep the spawn-target proof out of the live gateway (#4) ([`04297dc`](https://github.com/JLRoper/agent-worktree-gui/commit/04297dcd8c7ae7667cafe1896a8026d8618f0907))
- Let the board restart the gateway, or itself, and resume what that killed ([`eb0efe3`](https://github.com/JLRoper/agent-worktree-gui/commit/eb0efe3f70fc7667ceb2b13ef9f7ec538b64390e))
- Let a remote browser in with a token, and refuse off-machine writes without one ([`e31f949`](https://github.com/JLRoper/agent-worktree-gui/commit/e31f949e9092d10c9df0d0bfa7d41dc2c4a50952))
- Keep the token in PANEL_TOKEN, not in a tracked config file ([`08507ae`](https://github.com/JLRoper/agent-worktree-gui/commit/08507ae56adcd32a62c731ead18c24a20d68c11a))
- Let the worktree chart scroll sideways instead of squeezing ten columns (#11) ([`c9d8ac8`](https://github.com/JLRoper/agent-worktree-gui/commit/c9d8ac8ac4b2212009b6a07bf30d377f9192647e))
- Point the off-machine refusal at PANEL_TOKEN, not config.json ([`5a0724f`](https://github.com/JLRoper/agent-worktree-gui/commit/5a0724fda26af98694ac4ab281918890937f96f5))
- Stop an agent's question staying prose with no clarify box ([`2a9e98e`](https://github.com/JLRoper/agent-worktree-gui/commit/2a9e98ef4f9897b93520bbd0c164909233222edf))
- Read every action line a finished turn wrote, and carry each one out on its own ([`91d0362`](https://github.com/JLRoper/agent-worktree-gui/commit/91d0362b13d8ad2eccf8cab883f31c4de8072867))
- Stop offering an approval the gateway has already decided ([`a050ce0`](https://github.com/JLRoper/agent-worktree-gui/commit/a050ce094d69eb32dfdbf124b52401613bbf5f98))
- A verify script's scratch store goes with its run ([`8547ac4`](https://github.com/JLRoper/agent-worktree-gui/commit/8547ac47a11db77ecec7d83bf979cd3f6824f5db))
- Monitor Claude Code sessions alongside Hermes ([`b16158f`](https://github.com/JLRoper/agent-worktree-gui/commit/b16158fc5e07401fb319352f54175a06616d2296))
- Bump version to 0.2.0 ([`861652e`](https://github.com/JLRoper/agent-worktree-gui/commit/861652ed00589c5133500d902ab0ff75f195f034))

## v0.1.0 — 2026-10-20 · 1 commit

[`0d3d3a8`](https://github.com/JLRoper/agent-worktree-gui/commit/0d3d3a89179e819b972e1022f59e5854e55f17a9)

### Other

- Worktree monitor panel: worktree dashboard + Hermes agent launcher ([`0d3d3a8`](https://github.com/JLRoper/agent-worktree-gui/commit/0d3d3a89179e819b972e1022f59e5854e55f17a9))
