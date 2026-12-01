# Connectivity rigs

Both run against a local database emulator and the real `api/proxy.ts`. Nothing reaches the live site.

```
export PLAYWRIGHT=<folder of an installed playwright package>
export EMULATOR_JAR=<firebase-database-emulator jar>
export JAVA=<java, if it is not on the path>

node scripts/connectivity/match.mjs            # two Slugs players, one behind each fault
node scripts/connectivity/match.mjs '^403$'    # only the cases whose name matches
node scripts/connectivity/page.mjs             # the built app: games, lobby, saves, deploys
BROWSER=webkit node scripts/connectivity/page.mjs
```

`match.mjs` runs every fault twice, on the player whose turn it is and on the one waiting. A case fails if the two players' states differ on any tick, if either does not carry on once the fault ends, or if the fault was never met. `PAR` sets how many matches run at once (3), `FAULT` and `AFTER` the milliseconds of fault and of waiting after it (15000, 20000).

Either exits 1 if a case failed or none ran. What they cannot show is how a given filter or VPN behaves: they produce the answers one could give.
