/** 乱数の最初の状態を、予測できない値で作る */
export function newRngState(): number[] {
  return [...crypto.getRandomValues(new Uint32Array(4))]
}
