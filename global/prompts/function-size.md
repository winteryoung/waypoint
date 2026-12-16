# Function size rule

Apply this rule to every function added or modified in this task:

- more than about 60 lines;
- nesting deeper than 3 levels;
- more than 7 local variables.

A function over any of these thresholds must be split, or left unsplit only with a concrete reason specific to that function that is stated in the report. Never treat the counts mechanically: the thresholds trigger the check, and an unsplit function without a concrete reason fails the check.
