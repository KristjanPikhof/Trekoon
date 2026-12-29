# Clients, platforms and UI

Trace each changed API, event or file format from the writer to its readers, including unchanged clients. Compare field names, defaults and error handling. Can supported versions still exchange data during rollout? Check documented platform differences before calling a missing feature a bug.

Suppose the reports API renames `url` to `downloadUrl`. The untouched iOS view in `Reports.swift` hides Download when `url` is absent. Keep both fields until supported clients migrate. A kiosk documented as view-only never reads the field and needs no Download action.

Compare controls with the project's design guide and shared components. Inspect accessible names and try keyboard navigation. Can you see focus as you tab through the controls and activate each action? Closing a dialog should return focus to its opener.

If a duplicate Download control responds to clicks but ignores Enter, point to the shared `Button`. A custom range slider makes sense when the shared slider has only one handle. Check that keyboard users can adjust both ends independently.
