# Decisions: Route management UI

## D1. Weekly input

Four weekly rotations per turn for each rotation per week keeps integer engine schedules and the existing 600-hour budget. This models 28 scheduled days. Preserve exact legacy frequencies on unrelated edits.

## D2. Traffic and estimates

The renderer groups corridors and omits some services. Assignments therefore own the table, while the map shows the last demand snapshot paired with its input edges. Save files contain no settlement history, so results reset on reload.

Catchment potential and half-full cargo give an inexpensive estimate without settling a turn per input change. The ±20% band illustrates uncertainty and does not guarantee an outcome. Actual competition, connecting passengers and operating costs can materially change results.

## D3. Starter aircraft

Until purchasing ships, a free unbased aircraft lets players try the entire flow, including base selection. It incurs standard ongoing costs even before the player opens a route. Supplying runway data for three airports supports a two-route chain while retaining existing restrictions.
