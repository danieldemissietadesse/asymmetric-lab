async page => {
  const errors = [];
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const click = selector => page.locator(selector).click();
  const contains = async (selector, text) => {
    const content = await page.locator(selector).textContent();
    assert(content.includes(text), selector + ' contains ' + content + ', expected ' + text);
  };
  const fits = async () => assert(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('button.node')].every(b => b.scrollWidth <= b.clientWidth)
  ), 'Content clipped at width ' + page.viewportSize().width);
  page.on('pageerror', e => errors.push(String(e)));
  await page.reload();
  await page.locator('#app').waitFor();
  for (const width of [320,375,390,700,731,850,900,1081,1200,1440]) {
    await page.setViewportSize({width, height: 920});
    await fits();
  }
  await contains('#decision','Blocked');
  await contains('#edge','Withheld');
  await click('#inspect');
  await contains('#cost','$0.00');
  await click('#timeline button:first-child');
  await contains('#decision','Watch');
  await click('#timeline button:last-child');
  await contains('#decision','25 YES');
  await contains('#yes','$18.25');
  await contains('#no','−$6.75');
  await page.locator('#cap').press('Home');
  await contains('#decision','Over cap');
  await page.locator('#cap').press('ArrowRight');
  await page.locator('#cap').press('ArrowRight');
  await contains('#decision','1 YES');
  await contains('#cost','$0.27');
  await click('#resetCap');
  await contains('#decision','25 YES');
  for (const width of [320,390,731,851,1440]) {
    await page.setViewportSize({width,height:900});
    await fits();
  }
  await click('#timeline button:nth-child(2)');
  await click('#inspect');
  await contains('#status','13-point');
  await contains('#page','1/2');
  await click('#node-rally');
  await contains('#page','1/3');
  await click('#previous');
  await contains('#page','3/3');
  await contains('#trace','Fund inflows');
  await click('#next');
  await contains('#page','1/3');
  await page.selectOption('#mode','dependencies');
  assert(await page.locator('#pager').isHidden(),'Single route has no pager');
  await page.selectOption('#limit','80');
  await contains('#trace','No route');
  await contains('#status','13-point');
  await click('#test');
  await page.locator('#upper').press('Home');
  await contains('#sim','Passes');
  await contains('#decision','Blocked');
  await contains('#node-upper','68%');
  await click('#reset');
  await contains('#sim','13 points');
  await click('#test');
  await click('#timeline button:nth-child(3)');
  await click('#logBtn');
  await page.selectOption('#filter','stale');
  await contains('#rows','07:58');
  assert(await page.locator('#rows tr').count()===1,'Expected exactly one stale report');
  await click('#timeline button:first-child');
  assert(await page.locator('#empty').isVisible(),'Expected empty stale filter');
  await click('#timeline button:last-child');
  await contains('#status','align');
  await page.selectOption('#filter','all');
  await contains('#rows','Corrects #8');
  assert(await page.locator('#rows tr').count()===10,'Expected ten updates');
  for (const width of [1440,851,830,375,320]) {
    await page.setViewportSize({width,height:840});
    await fits();
  }
  await click('#rows tr:first-child button');
  await contains('#title','Close ≥ 105');
  await contains('#prob','31%');
  await click('#node-demand');
  await contains('#trace','starting signal');
  await click('#test');
  await fits();
  assert(!errors.length,errors.join('; '));
  return 'OK: paper risk, exposure, settlement, desktop and mobile map, route controls, slider, all checkpoints, event log and filter';
}
