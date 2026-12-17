# Issue tracker: Local Markdown

Tasks and specifications for this repository live under `.scratch/`.

## Conventions

- Use one directory per feature: `.scratch/<feature-slug>/`.
- Store the feature specification at `.scratch/<feature-slug>/spec.md`.
- Store implementation issues individually at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`.
- Append discussion and follow-up notes under a `## Comments` heading.

## Skill operations

When a skill says to publish to the issue tracker, create the corresponding Markdown file under `.scratch/<feature-slug>/`, creating the directory when needed.

When a skill says to fetch a ticket, read the referenced local Markdown file. The user will normally provide its path or issue number.
