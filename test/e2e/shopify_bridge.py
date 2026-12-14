"""E2E: mock Shopify page (other origin) drives the 360° iframe.
Run `npm run seed -- <app_url> <password> <rendersDir>` first; it prints the product id.
usage: python3 test/e2e/shopify_bridge.py PRODUCT_ID [app_url] [shop_url]"""
import asyncio, sys, os
from playwright.async_api import async_playwright
PID=sys.argv[1]; APP=sys.argv[2] if len(sys.argv)>2 else 'http://localhost:3000'; SHOP=sys.argv[3] if len(sys.argv)>3 else 'http://localhost:4001'
CHROME=dict(executable_path=os.environ['CHROME']) if os.environ.get('CHROME') else {}
ok=[]; fail=[]
def check(name, cond, extra=''):
    (ok if cond else fail).append(name); print(('PASS ' if cond else 'FAIL ')+name, extra)
async def viewer_frame(pg):
    await pg.wait_for_selector('iframe', timeout=20000)
    for _ in range(50):
        fs=[fr for fr in pg.frames if '/embed/' in fr.url]
        if fs: break
        await pg.wait_for_timeout(200)
    f = fs[0]
    await f.wait_for_function('window.__sofa3d && document.getElementById("status").className==="hidden"', timeout=60000)
    return f
async def state(f): return await f.evaluate('window.__sofa3d.state()')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**CHROME)
        pg = await b.new_page(viewport={'width':1300,'height':850})
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        # 1. product-id mode, default variant (Moss has renders)
        await pg.goto(f'{SHOP}/index.html?app={APP}&product={PID}')
        f = await viewer_frame(pg)
        st = await state(f)
        vid = await pg.eval_on_selector('#variant-id','e=>e.value')
        check('initial variant synced', st['variantId']==vid and st['frames']>0, str(st))
        # 2. drag turns the product
        box = await pg.eval_on_selector('iframe', 'e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2, r.y+r.height/2]}')
        await pg.mouse.move(*box); await pg.mouse.down(); await pg.mouse.move(box[0]+150, box[1], steps=10); await pg.mouse.up()
        await pg.wait_for_timeout(800)
        st2 = await state(f)
        check('drag right turns to later angles', st2['frame'] != st['frame'], f"{st['frame']} -> {st2['frame']}")
        # 3. a colour without renders says so, and switching back keeps the angle
        await pg.click('fieldset span:text-is("Ash")')
        await f.wait_for_function("window.__sofa3d.state().selections.Colour==='Ash'", timeout=10000)
        check('colour without renders shows a message', 'No 360' in await f.inner_text('#status-text'))
        await pg.click('fieldset span:text-is("Moss")')
        await f.wait_for_function("window.__sofa3d.state().spin && document.getElementById('status').className==='hidden'", timeout=10000)
        check('angle kept across colour changes', (await state(f))['frame']==st2['frame'])
        # 4. JS API + deep link
        await pg.evaluate("Sofa3D.setOptions({Colour:'Ash'})")
        await f.wait_for_function("window.__sofa3d.state().selections.Colour==='Ash'", timeout=10000)
        check('JS API setOptions', True)
        target = vid  # the Moss variant from step 1
        await pg.goto(f'{SHOP}/index.html?app={APP}&product={PID}&variant={target}')
        f = await viewer_frame(pg)
        check('deep-linked ?variant= preselected', (await state(f))['variantId']==target)
        # 5. unknown handle renders nothing
        await pg.goto(f'{SHOP}/index.html?app={APP}&product={PID}&mode=handle&handle=no-such-sofa')
        await pg.wait_for_timeout(2500)
        hidden = await pg.eval_on_selector('[data-sofa3d-handle]','e=>e.style.display==="none" && !e.querySelector("iframe")')
        check('unknown handle renders nothing', hidden)
        check('no page errors', not errs, str(errs))
        print(f'\n{len(ok)} passed, {len(fail)} failed')
        await b.close()
        sys.exit(1 if fail else 0)
asyncio.run(main())
