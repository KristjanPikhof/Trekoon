# Engineering and simplification

Who owns each decision and each piece of state? Follow a change through its callers. Where would someone have to update the same rule twice? Show how tight coupling, a broad interface or an unnecessary layer makes a specific mistake more likely.

Before recommending removal, compare inputs, outputs, side effects and errors. Check tests, configuration and indirect callers for uses of apparently dead code, flags or dependencies. Say what can go now and what needs migration or more evidence. Preserve agreed behaviour, including rare recovery paths.

For example, two importers have identical row decoders. They can share one decoder if it returns the same values and errors for both. A normal import stops at a malformed row. Recovery records the line number and continues. Keep that choice in each caller so recovery can still reach later rows.
