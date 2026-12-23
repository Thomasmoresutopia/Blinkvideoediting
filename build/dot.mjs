// Fabrique src/core/dot.ts : produit scalaire vectorisé, en WebAssembly SIMD. À relancer si la formule change : node build/dot.mjs
import fs from 'node:fs'
import wabt from 'wabt'
const wat = `(module (memory (import "e" "m") 1 65536)
 ;; vecteurs i8 (768 par ligne), requête i16, sortie i32 : une somme par ligne
 (func (export "dot") (param $v i32) (param $q i32) (param $o i32) (param $n i32)
  (local $a v128) (local $x v128) (local $k i32)
  (block $end (loop $row
   (br_if $end (i32.eqz (local.get $n)))
   (local.set $a (v128.const i32x4 0 0 0 0)) (local.set $k (i32.const 0))
   (loop $col
    (local.set $x (v128.load (local.get $v)))
    (local.set $a (i32x4.add (local.get $a) (i32x4.add
     (i32x4.dot_i16x8_s (i16x8.extend_low_i8x16_s (local.get $x)) (v128.load (i32.add (local.get $q) (local.get $k))))
     (i32x4.dot_i16x8_s (i16x8.extend_high_i8x16_s (local.get $x)) (v128.load offset=16 (i32.add (local.get $q) (local.get $k)))))))
    (local.set $v (i32.add (local.get $v) (i32.const 16)))
    (br_if $col (i32.lt_u (local.tee $k (i32.add (local.get $k) (i32.const 32))) (i32.const 1536))))
   (i32.store (local.get $o) (i32.add (i32.add (i32x4.extract_lane 0 (local.get $a)) (i32x4.extract_lane 1 (local.get $a))) (i32.add (i32x4.extract_lane 2 (local.get $a)) (i32x4.extract_lane 3 (local.get $a)))))
   (local.set $o (i32.add (local.get $o) (i32.const 4))) (local.set $n (i32.sub (local.get $n) (i32.const 1))) (br $row)))))`
const m = (await wabt()).parseWat('dot.wat', wat, { simd: true }); m.validate()
fs.writeFileSync('src/core/dot.ts', `// Fabriqué par build/dot.mjs.\nexport const DOT = '${Buffer.from(m.toBinary({}).buffer).toString('base64')}'\n`)
