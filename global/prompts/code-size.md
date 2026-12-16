# Code size rule

Apply this rule to every code file and function added or modified in this task; files read along the way but not added or modified are not checked.

- Function thresholds: more than about 60 lines; nesting deeper than 3 levels; more than 7 local variables. A function over any threshold must be split, or left unsplit only with a concrete reason specific to that function that is stated in the report. Never treat the counts mechanically: the thresholds trigger the check, and an unsplit function without a concrete reason fails the check.
- File threshold: a code file with more than about 400 non-blank lines triggers the check. Once triggered, if the file contains multiple responsibility blocks that can each be named independently, the file is clearly unsuitable and must be split; otherwise it may be kept only with a concrete reason specific to that file. Never treat line counts mechanically, and apply the file threshold only to code files, never to docs or templates.
- A split keeps behavior unchanged; tests that cover the moved code move with it and keep passing.
