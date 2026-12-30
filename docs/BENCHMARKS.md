# Mesures

Même machine que [BENCHMARK_BASELINE.md](BENCHMARK_BASELINE.md), même commande : `node tests/bench/measure.mjs`.

| Mesure | 2.1.0 | 3.0 | Lot |
| --- | --- | --- | --- |
| Poser 3 000 plans d'un coup | 9 658 ms | 103 ms | Phase 1 : la fin de chaque piste est tenue à jour au lieu d'être recalculée à chaque plan |
| Poser 500 plans | 232 ms | 18 ms | Phase 1 |
