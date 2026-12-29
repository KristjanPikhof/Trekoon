# Intent

Read the original request and later corrections in order. Keep the requirements each correction leaves intact. Set aside superseded requests and explicit exclusions.

For each remaining goal and agreed acceptance criterion, name an outcome the user can observe. Where does the code deliver it? Check whether the tests would still pass if that behavior were missing.

Suppose the user asks for a CSV of all rows, then says "Export only the selected rows. Leave PDF export alone." A test that selects every row still passes when `exportCsv()` always writes `allRows`. Select only A from rows A and B. The CSV includes B too. Flag the extra row and suggest passing `selectedRows` to the CSV writer. The correction replaces the all-rows requirement and explicitly excludes PDF.
