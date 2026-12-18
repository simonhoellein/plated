// Distributes measured blocks over pages. The renderer measures every block of a card
// (title, meta line, headings, ingredient rows, steps …) and this function decides
// where the pages break. It knows nothing about the DOM, so it is unit tested.
//
// block: { height, spaceBefore, keepWithNext, breakBefore }
//   height        outer height including spaceBefore
//   spaceBefore   gap above the block, dropped when the block starts a page
//   keepWithNext  the block moves to the next page together with the block after it
//                 (headings never end a page)
//   breakBefore   the block always starts a new page
// capacity: { first, rest } usable content height of the first and the following pages
//
// Returns { pages: [[blockIndex, …], …], overflow: [blockIndex, …] }. A block taller than
// a page gets a page of its own and is listed in overflow.
export function paginate(blocks, capacity) {
  const pages = [[]];
  const overflow = [];
  let used = 0;
  const cap = () => (pages.length === 1 ? capacity.first : capacity.rest);
  const cost = (b, atTop) => Math.max(0, b.height - (atTop ? b.spaceBefore || 0 : 0));
  const newPage = () => {
    pages.push([]);
    used = 0;
  };

  // Height of block i plus the blocks chained to it by keepWithNext, as placed from `atTop`.
  const chainCost = (i, atTop) => {
    let total = cost(blocks[i], atTop);
    let j = i;
    while (blocks[j].keepWithNext && j + 1 < blocks.length && !blocks[j + 1].breakBefore) {
      j += 1;
      total += cost(blocks[j], false);
    }
    return total;
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const page = pages[pages.length - 1];
    if (b.breakBefore && page.length) newPage();
    else if (page.length && used + chainCost(i, false) > cap() + 0.5) {
      // Only move the chain if it fits on an empty page; otherwise it would move forever.
      if (chainCost(i, true) <= capacity.rest || used + cost(b, false) > cap() + 0.5) newPage();
    }
    const atTop = pages[pages.length - 1].length === 0;
    const c = cost(b, atTop);
    if (atTop && c > cap() + 0.5) overflow.push(i);
    pages[pages.length - 1].push(i);
    used += c;
  }
  return { pages, overflow };
}
