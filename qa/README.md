# QA fixtures

These files are only used by `npm run capture:docs` and local manual QA. They are
not copied into the app's production bundle.

- `chinese-meeting.wav` — synthetic three-voice Mandarin audio generated locally
  with macOS text-to-speech for pipeline testing. No real person's voice.
- `ami-90.wav` — first 90 seconds of the AMI Meeting Corpus meeting
  [ES2002a](https://groups.inf.ed.ac.uk/ami/corpus/), used to check real human
  multi-speaker processing. AMI is licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This excerpt is not
  redistributed inside the CueMatch app; it is a test fixture.
- `teams-names.vtt` — a synthetic Teams-style VTT used to verify name/timeline
  alignment and word-level turn splitting.
