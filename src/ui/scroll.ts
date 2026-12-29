/** 縦にスクロールする要素の、今の位置 */
export type ScrollPosition = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>

/** 上と下に、隠れた行があるか。拡大表示では端数が出るので、1 未満は無視する */
export const hiddenParts = ({ scrollTop, scrollHeight, clientHeight }: ScrollPosition) => ({
  above: scrollTop >= 1,
  below: scrollHeight - clientHeight - scrollTop >= 1,
})
