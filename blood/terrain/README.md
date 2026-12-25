# Terrain in Blood (experiment)

`terrain.blood` computes the same heights as `src/world/terrain.ts`. The game loads the compiled module, `src/world/terrain.wasm`, and falls back to TypeScript if it cannot.

Blood is pre-alpha and changes between versions, so the compiled module is committed. It was built with Blood 0.0.22. To rebuild it, with Clang and `wasm-ld` installed:

```sh
cd blood/terrain
blood test
blood build terrain.root -o ../../src/world/terrain.wasm --cdylib --target wasm32-unknown-unknown
```
