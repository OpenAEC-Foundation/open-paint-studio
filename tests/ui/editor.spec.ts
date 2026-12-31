import { test, expect } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { ImageMagick,MagickColors,MagickFormat } from '@imagemagick/magick-wasm';
import { initializeDecoder } from '../../shared/image-decoder';
import { readFileSync } from 'node:fs';
import { newDocument } from '../../shared/document';
import { schemaVersion } from '../../shared/schema';
test('draw, undo/redo, export, transform and restore a local draft', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const surface = page.getByLabel('Drawing surface', { exact: true }); const box = await surface.boundingBox(); expect(box).not.toBeNull();
  await page.getByRole('button', { name: 'Rechthoek', exact: true }).click();
  await page.mouse.move(box!.x + 35, box!.y + 35); await page.mouse.down(); await page.mouse.move(box!.x + 200, box!.y + 150, { steps: 10 }); await page.mouse.up();
  await expect(page.locator('.history-item')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(page.locator('.history-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click(); await expect(page.locator('.history-item')).toHaveCount(1);
  await page.locator('.home-ribbon summary').filter({hasText:'Exporteren'}).click(); const downloadEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'PNG', exact: true }).click();
  const download = await downloadEvent; expect(download.suggestedFilename()).toBe('Untitled.png'); expect(await download.failure()).toBeNull();
  await page.getByRole('button', { name: 'Afbeelding', exact: true }).click(); await page.getByRole('button', { name: '90° rechts', exact: true }).click();
  await expect(page.locator('.dimension-pair')).toContainText('800');
  await expect(page.locator('.dimension-pair > div').first()).toContainText('800');
  await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  await page.reload(); await expect(page.locator('.dimension-pair > div').first()).toContainText('800'); await expect(page.locator('.history-item')).toHaveCount(1);
});
test('the File menu shows the app icon in every theme, the inspector footer keeps the Foundation symbol', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const icon = page.locator('.backstage header img'), footer = page.locator('.inspector-footer img');
  for (const theme of ['light', 'dark', 'blueprint', 'high-contrast-dark', 'high-contrast-light']) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); const settings = page.getByRole('dialog', { name: 'Instellingen' });
    await settings.getByLabel('Thema', { exact: true }).selectOption(theme); await settings.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-oa-theme', theme);
    await page.locator('.ribbon-tabs').getByRole('button', { name: 'Bestand', exact: true }).click();
    await expect(page.locator('.backstage header').getByRole('img', { name: 'Open Paint Studio' })).toBeVisible();
    expect(await icon.getAttribute('src'), theme).toMatch(/(^|\/)app-icon\.svg$/);
    expect(await icon.evaluate((img: HTMLImageElement) => ({ loaded: img.complete && img.naturalWidth > 0, content: getComputedStyle(img).content })), theme).toEqual({ loaded: true, content: 'normal' });
    expect(await footer.getAttribute('src'), theme).toMatch(/brand\/openaec-symbol-transparent\.svg$/);
    await page.locator('.backstage').getByRole('button', { name: 'Close' }).click(); await expect(page.locator('.backstage')).toHaveCount(0);
  }
});
test('settings switch language and theme', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog'); await dialog.getByLabel('Thema', { exact: true }).selectOption('dark'); await dialog.getByLabel('Taal', { exact: true }).selectOption('en');
  await expect(dialog.getByRole('heading', { name: 'Settings' })).toBeVisible(); await expect(page.locator('html')).toHaveAttribute('data-oa-theme', 'dark');
});

test('themes saved before the Blueprint migration open as their Blueprint counterpart', async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('paint-theme', 'forge'); sessionStorage.setItem('seeded', '1'); } });
  await page.goto('/'); await expect(page.locator('html')).toHaveAttribute('data-oa-theme', 'dark');
  await page.evaluate(() => localStorage.setItem('paint-theme', 'contrast')); await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-oa-theme', 'high-contrast-dark');
});
test('open an image, resize it and crop a region', async ({ page }) => {
  const sample = createCanvas(100, 80), ctx = sample.getContext('2d');
  ctx.fillStyle = '#2563eb'; ctx.fillRect(0, 0, 100, 80);
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: sample.toBuffer('image/png') });
  await expect(page.locator('.dimension-pair > div').first()).toContainText('100',{timeout:25000});
  await page.getByRole('button', { name: 'Afbeelding', exact: true }).click(); await page.getByRole('button', { name: 'Formaat wijzigen', exact: true }).click();
  const dialog = page.getByRole('dialog'); await dialog.getByLabel('Breedte', { exact: true }).fill('120'); await dialog.getByLabel('Hoogte', { exact: true }).fill('100'); await dialog.getByRole('button', { name: 'Toepassen', exact: true }).click();
  await expect(page.locator('.dimension-pair > div').first()).toContainText('120');
  await page.getByRole('button', { name: 'Bijsnijden', exact: true }).click();
  const surface = page.getByLabel('Drawing surface', { exact: true }); const box = await surface.boundingBox(); expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * .2, box!.y + box!.height * .2); await page.mouse.down(); await page.mouse.move(box!.x + box!.width * .8, box!.y + box!.height * .8, { steps: 5 }); await page.mouse.up();
  await expect(page.locator('.dimension-pair > div').first()).toContainText('72'); await expect(page.locator('.dimension-pair > div').last()).toContainText('60');
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(page.locator('.dimension-pair > div').first()).toContainText('120');
});
test('Start exposes image controls, inline text and retained SVG objects',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Formaat wijzigen',exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Vectorobjecten behouden',exact:true})).toBeChecked();
  const surface=page.getByLabel('Drawing surface',{exact:true}),box=await surface.boundingBox();expect(box).not.toBeNull();
  await page.getByRole('button',{name:'Tekst',exact:true}).click();await surface.click({position:{x:60,y:60}});
  await page.getByLabel('Tekstinhoud',{exact:true}).fill('Editable vector');await page.getByRole('button',{name:'Tekst toepassen',exact:true}).click();
  await expect(page.locator('.history-item')).toHaveCount(1);
  await page.getByRole('button',{name:'Objecten selecteren',exact:true}).click();
  await surface.click({position:{x:65,y:65}});await expect(page.locator('.selection-outline')).toBeVisible();
  await page.mouse.move(box!.x+65,box!.y+65);await page.mouse.down();await page.mouse.move(box!.x+120,box!.y+110,{steps:5});await page.mouse.up();
  await page.locator('.home-ribbon summary').filter({hasText:'Exporteren'}).click();const downloadEvent=page.waitForEvent('download');await page.getByRole('button',{name:'SVG',exact:true}).click();
  const downloaded=await downloadEvent;const path=await downloaded.path();expect(path).not.toBeNull();const svg=readFileSync(path!,'utf8');expect(svg).toContain('<text');expect(svg).toContain('Editable vector');expect(svg).not.toContain('<image');
  await page.getByRole('button',{name:'Focusmodus',exact:true}).first().click();await expect(page.locator('.paint-ribbon')).not.toBeVisible();await page.getByRole('button',{name:'Focusmodus',exact:true}).first().click();await expect(page.locator('.paint-ribbon')).toBeVisible();
});
test('browser worker decodes a TIFF without a backend',async({page})=>{
  await initializeDecoder(readFileSync(new URL(import.meta.resolve('@imagemagick/magick-wasm/magick.wasm'))));
  const bytes=ImageMagick.read(MagickColors.Blue,80,64,image=>image.write(MagickFormat.Tiff,data=>Buffer.from(data)));
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({name:'scan.tiff',mimeType:'image/tiff',buffer:bytes});
  await expect(page.locator('.dimension-pair > div').first()).toContainText('80',{timeout:25000});await expect(page.locator('.dimension-pair > div').last()).toContainText('64');
  await expect(page.locator('.history-item')).toHaveCount(1);
});
test('SVG import uses the browser renderer',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#d97706"/></svg>';
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({name:'drawing.svg',mimeType:'image/svg+xml',buffer:Buffer.from(svg)});
  await expect(page.locator('.dimension-pair > div').first()).toContainText('96');await expect(page.locator('.dimension-pair > div').last()).toContainText('64');
});
test('cropping retains a fill when its original seed lies outside the crop',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  const doc={...newDocument(64,64),operations:[{type:'fill',at:{x:5,y:5},color:'#d97706'}]};
  await page.evaluate(async value=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const request=indexedDB.open('openaec-paint',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction('drafts','readwrite');tx.objectStore('drafts').put(value,'current');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});db.close();
  },doc);
  await page.reload();
  await expect(page.locator('.dimension-pair > div').first()).toContainText('64');
  await page.getByRole('button',{name:'Bijsnijden',exact:true}).click();
  const surface=page.getByLabel('Drawing surface',{exact:true}),box=await surface.boundingBox();expect(box).not.toBeNull();
  await page.mouse.move(box!.x+box!.width*.25,box!.y+box!.height*.25);await page.mouse.down();await page.mouse.move(box!.x+box!.width*.75,box!.y+box!.height*.75,{steps:4});await page.mouse.up();
  await expect(page.locator('.dimension-pair > div').first()).toContainText('32');
  await expect.poll(()=>page.locator('canvas.drawing').first().evaluate(canvas=>Array.from((canvas as HTMLCanvasElement).getContext('2d')!.getImageData(1,1,1,1).data))).toEqual([217,119,6,255]);
});
test('desktop file launch imports binary image data once and updates the window title', async ({page}) => {
  const image=createCanvas(73,41);image.getContext('2d').fillRect(0,0,73,41);
  await page.addInitScript((bytes:number[])=>{
    let pending=true;
    const bridge={reads:0,title:''};
    Object.assign(window,{
      paintLaunchCheck:bridge,
      __TAURI_EVENT_PLUGIN_INTERNALS__:{unregisterListener:()=>{}},
      __TAURI_INTERNALS__:{
        metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,
        invoke:async(command:string,args?:{value?:string})=>{
          if(command==='launch_file')return pending?'Launch image.png':null;
          if(command==='read_launch_file'){pending=false;bridge.reads++;return Uint8Array.from(bytes).buffer;}
          if(command==='plugin:window|set_title')bridge.title=args?.value||'';
          return 1;
        },
      },
    });
  },Array.from(image.toBuffer('image/png')));
  await page.goto('/');
  await expect(page.locator('.document-tab.active')).toContainText('Launch image.ifcx');
  await expect(page.locator('.dimension-pair > div').first()).toContainText('73');
  await expect(page.locator('.dimension-pair > div').last()).toContainText('41');
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'paintLaunchCheck'))).toEqual({reads:1,title:'Launch image — OpenAEC Paint Studio'});
});

test('Escape cancels drawing and inline text and returns to selection', async ({page}) => {
  await page.goto('/');
  await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  const surface=page.getByLabel('Drawing surface',{exact:true});
  const box=(await surface.boundingBox())!;
  await page.mouse.move(box.x+25,box.y+25);await page.mouse.down();await page.mouse.move(box.x+90,box.y+70);
  await page.keyboard.press('Escape');await page.mouse.up();
  const selection=page.getByRole('button',{name:'Objecten selecteren',exact:true});
  await expect(selection).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.history-item')).toHaveCount(0);
  await page.getByRole('button',{name:'Tekst',exact:true}).click();await surface.click({position:{x:60,y:60}});
  const text=page.getByLabel('Tekstinhoud',{exact:true});await text.fill('Annuleren');await text.press('Escape');
  await expect(text).not.toBeVisible();await expect(selection).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.history-item')).toHaveCount(0);
});

test('Open filters image files and offers a separate project picker', async ({page}) => {
  await page.goto('/');
  const event=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Openen',exact:true}).click();
  const picker=await event;
  const accepted=await picker.element().getAttribute('accept');
  expect(accepted).toContain('image/*');expect(accepted).toContain('.psd');expect(accepted).toContain('.heic');
  expect(accepted).not.toContain('.oapaint');expect(accepted).not.toContain('.pdf');await picker.setFiles([]);
  await page.getByRole('button',{name:'Bestand',exact:true}).click();
  const projectEvent=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'IFCX openen',exact:true}).click();
  const projectPicker=await projectEvent;
  expect(await projectPicker.element().getAttribute('accept')).toBe('.ifcx,.ifcxb');await projectPicker.setFiles([]);
});

test('IFCX exports include the image and reopen as the drawing',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  const surface=page.getByLabel('Drawing surface',{exact:true});
  await surface.click({position:{x:60,y:60}});
  await expect(page.locator('.history-item')).toHaveCount(1);
  let binaryPath='';
  for(const format of ['IFCX','IFCXB']){
    await page.locator('.home-ribbon summary').filter({hasText:'Exporteren'}).click();
    const event=page.waitForEvent('download');await page.getByRole('button',{name:format,exact:true}).click();
    const file=await event;expect(file.suggestedFilename()).toBe(`Untitled.${format.toLowerCase()}`);
    const path=(await file.path())!;
    const {readRasterIfcx}=await import('../../shared/ifcx');
    const image=await readRasterIfcx(new Uint8Array(readFileSync(path)));
    expect(image.width).toBe(1200);expect(image.height).toBe(800);expect(image.uri).toMatch(/^data:image\/png;base64,/);
    if(format==='IFCXB')binaryPath=path;
    await expect(page.locator('.history-item')).toHaveCount(1);
  }
  await page.keyboard.press('Control+z');await expect(page.locator('.history-item')).toHaveCount(0);
  await page.locator('input[accept^=".ifcx"]').setInputFiles({name:'raster.ifcxb',mimeType:'application/octet-stream',buffer:readFileSync(binaryPath)});
  // The open window shows the details of the chosen file before it opens.
  const details=page.getByRole('dialog',{name:'IFCX openen'});
  await expect(details).toContainText('raster.ifcxb');await expect(details).toContainText('1200 × 800 px');await expect(details).toContainText(`IFCX-schemaversie${schemaVersion}`);
  await details.getByRole('button',{name:'Openen',exact:true}).click();
  await expect(details).toHaveCount(0);
  await expect(page.locator('.history-item')).toHaveCount(1);await expect(page.locator('.history-item')).toContainText('Penseel');
});

test('The app and the open window show the IFCX schema version, also when a file has none',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings=page.getByRole('dialog',{name:'Instellingen'});
  await expect(settings).toContainText(`IFCX-schemaversie ${schemaVersion}`);await settings.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'Bestand',exact:true}).click();
  await expect(page.locator('.backstage')).toContainText(`IFCX-schemaversie ${schemaVersion}`);await page.locator('.backstage').getByRole('button',{name:'Close'}).click();
  const {rasterIfcx}=await import('../../shared/ifcx');
  const old=rasterIfcx('Oud',2,2,`data:image/png;base64,${createCanvas(2,2).toBuffer('image/png').toString('base64')}`);
  const pick=(name:string,value:object)=>page.locator('input[accept^=".ifcx"]').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  const details=page.getByRole('dialog',{name:'IFCX openen'});
  await pick('oud.ifcx',{...old,header:{...old.header,openaecSchema:undefined},imports:[]});
  await expect(details).toContainText('Niet vastgelegd in dit bestand');
  await details.getByRole('button',{name:'Close'}).click();await expect(details).toHaveCount(0);
  await expect(page.locator('.history-item')).toHaveCount(0);
  await pick('nieuwer.ifcx',{...old,header:{...old.header,openaecSchema:'2027.3.1'}});
  await expect(details).toContainText('2027.3.1');await details.getByRole('button',{name:'Openen',exact:true}).click();
  await expect(page.locator('.dimension-pair > div').first()).toContainText('2');await expect(page.locator('.history-item')).toHaveCount(1);
});

test('Save uses IFCX with an embedded PNG',async({page})=>{
  await page.goto('/');await expect(page.getByText('Concept opgeslagen op dit apparaat',{exact:true})).toBeVisible();
  const event=page.waitForEvent('download');await page.getByRole('button',{name:'Save',exact:true}).click();
  const file=await event;expect(file.suggestedFilename()).toBe('Untitled.ifcx');
  const {readRasterIfcx}=await import('../../shared/ifcx');
  const image=await readRasterIfcx(new Uint8Array(readFileSync((await file.path())!)));
  expect(image.width).toBe(1200);expect(image.height).toBe(800);
});

test('Ctrl + wheel zooms the canvas while ordinary wheel keeps the zoom level', async ({page}) => {
  await page.goto('/');
  await expect(page.getByText('Concept opgeslagen op dit apparaat', {exact:true})).toBeVisible();
  const zoom = page.locator('.statusbar input[type=range]');
  const initial = Number(await zoom.inputValue());
  await page.getByLabel('Drawing surface', {exact:true}).hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await expect(zoom).toHaveValue(String(initial + 10));
  await page.mouse.wheel(0, 100);
  await expect(zoom).toHaveValue(String(initial));
  await page.keyboard.up('Control');
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(150);
  await expect(zoom).toHaveValue(String(initial));
  for (const [key, delta, limit] of [['End', -100, '400'], ['Home', 100, '10']] as const) {
    await zoom.focus();
    await page.keyboard.press(key);
    await expect(zoom).toHaveValue(limit);
    const bounds = await page.locator('.canvas-workspace').boundingBox();
    await page.mouse.move(bounds!.x + 20, bounds!.y + 60);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, delta);
    await page.keyboard.up('Control');
    await page.waitForTimeout(150);
    await expect(zoom).toHaveValue(limit);
  }
});

test('holding the middle mouse button pans without drawing and releases outside the canvas', async ({page}) => {
  await page.goto('/');
  await expect(page.getByText('Concept opgeslagen op dit apparaat', {exact:true})).toBeVisible();
  const zoom = page.locator('.statusbar input[type=range]');
  await zoom.focus(); await page.keyboard.press('End');
  const scroll = page.locator('.canvas-scroll');
  await scroll.evaluate(element => { element.scrollLeft = 250; element.scrollTop = 250; });
  const box = (await scroll.boundingBox())!;
  const x = box.x + 200, y = box.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down({button:'middle'});
  await page.mouse.move(x + 80, y + 60, {steps:4});
  await expect(scroll).toHaveClass(/panning/);
  await expect.poll(() => scroll.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual([170, 190]);
  await page.mouse.move(x, box.y - 20, {steps:4});
  await page.mouse.up({button:'middle'});
  await expect(scroll).not.toHaveClass(/panning/);
  await expect(page.locator('.history-item')).toHaveCount(0);
  const after = await scroll.evaluate(element => [element.scrollLeft, element.scrollTop]);
  await page.mouse.move(x + 20, y + 20);
  expect(await scroll.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual(after);
  await page.mouse.down(); await page.mouse.move(x + 50, y + 50, {steps:3}); await page.mouse.up();
  await expect(page.locator('.history-item')).toHaveCount(1);
});

test('Ctrl+A selects all objects without selecting page text and preserves text editing', async ({page}) => {
  await page.goto('/');
  await expect(page.getByText('Concept opgeslagen op dit apparaat', {exact:true})).toBeVisible();
  const surface=page.getByLabel('Drawing surface',{exact:true});
  await page.getByRole('button',{name:'Rechthoek',exact:true}).click();
  const box=(await surface.boundingBox())!;
  for(const offset of [35,150]) {
    await page.mouse.move(box.x+offset,box.y+40);await page.mouse.down();
    await page.mouse.move(box.x+offset+50,box.y+90,{steps:3});await page.mouse.up();
  }
  await expect(page.locator('.history-item')).toHaveCount(2);
  await page.keyboard.press('Control+a');
  await expect(surface).toHaveClass(/tool-select/);
  await expect(page.locator('.selection-outline')).toBeVisible();
  expect(await page.evaluate(()=>window.getSelection()?.toString())).toBe('');
  const outline=(await page.locator('.selection-outline').boundingBox())!;
  // The two shapes with half their 8 px line on both sides.
  expect(outline.width).toBeCloseTo(165 + 8 * box.width / 1200, 0);
  await page.mouse.move(box.x+60,box.y+60);await page.mouse.down();
  await page.mouse.move(box.x+80,box.y+80,{steps:3});await page.mouse.up();
  const moved=(await page.locator('.selection-outline').boundingBox())!;
  expect(moved.x-outline.x).toBeCloseTo(20,0);
  expect(moved.width).toBeCloseTo(outline.width,0);
  await page.keyboard.press('Delete');await expect(page.locator('.history-item')).toHaveCount(0);
  await page.keyboard.press('Control+z');await expect(page.locator('.history-item')).toHaveCount(2);
  await page.getByRole('button',{name:'Tekst',exact:true}).click();
  await surface.click({position:{x:60,y:60}});
  const text=page.getByLabel('Tekstinhoud',{exact:true});
  await text.fill('Een tekst');await text.press('Control+a');await text.press('Backspace');
  await expect(text).toHaveValue('');
});

test('90° rotation goes to the left and to the right, from the menu in Home and from Image', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const sample = createCanvas(100, 60), ctx = sample.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 100, 60); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 20, 20);
  await page.locator('input[type=file][accept^="image/"]').setInputFiles({ name: 'hoek.png', mimeType: 'image/png', buffer: sample.toBuffer('image/png') });
  const size = page.locator('.canvas-caption'); await expect(size).toContainText('100 × 60');
  // Which corner is red, as [right, bottom].
  const corner = () => page.locator('canvas.drawing').first().evaluate(element => {
    const canvas = element as HTMLCanvasElement, at = (x: number, y: number) => canvas.getContext('2d')!.getImageData(Math.round(x * (canvas.width - 1)), Math.round(y * (canvas.height - 1)), 1, 1).data[1] < 60;
    return [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([x, y]) => at(.05 + x * .9, .05 + y * .9));
  });
  const ribbon = page.locator('.paint-ribbon'), left = ribbon.getByRole('button', { name: '90° links', exact: true }), right = ribbon.getByRole('button', { name: '90° rechts', exact: true });
  for (const open of [() => page.locator('.home-ribbon summary').filter({ hasText: 'Draaien / spiegelen' }).click(), () => page.getByRole('button', { name: 'Afbeelding', exact: true }).click()]) {
    await open(); await left.click(); await expect(size).toContainText('60 × 100'); await expect.poll(corner).toEqual([[0, 1]]);
    await page.keyboard.press('Control+z'); await expect(size).toContainText('100 × 60');
    await open(); await right.click(); await expect(size).toContainText('60 × 100'); await expect.poll(corner).toEqual([[1, 0]]);
    await page.keyboard.press('Control+z'); await expect.poll(corner).toEqual([[0, 0]]);
  }
});

test('Settings explains the keys and the limits in the chosen language', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog'); await expect(dialog.locator('.shortcut-list')).toContainText('Middelste muisknop'); await expect(dialog.locator('.help-notes')).toContainText('Elk tabblad heeft een concept');
  await dialog.getByLabel('Taal', { exact: true }).selectOption('en');
  await expect(dialog.locator('.shortcut-list')).toContainText('Middle button'); await expect(dialog.locator('.help-notes')).toContainText('Open PDF Studio'); await expect(dialog.locator('.shortcut-list dt')).toHaveCount(10);
});

test('after a click with Text you can type at once, and Ctrl+Enter applies it', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tekst', exact: true }).click(); await page.getByLabel('Drawing surface', { exact: true }).click({ position: { x: 80, y: 80 } });
  await page.keyboard.type('Balk 3'); await expect(page.getByLabel('Tekstinhoud', { exact: true })).toHaveValue('Balk 3'); // B and L are also shortcuts
  await page.keyboard.press('Control+Enter'); await expect(page.locator('.history-item')).toHaveCount(1); await expect(page.locator('.history-item')).toContainText('Tekst');
});

test('the size has arrows that are always there, and can be typed', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const field = page.getByLabel('Grootte', { exact: true }), larger = page.getByRole('button', { name: 'Groter', exact: true }), smaller = page.getByRole('button', { name: 'Kleiner', exact: true });
  await expect(larger).toBeVisible(); await expect(smaller).toBeVisible(); for (const button of [larger, smaller]) { const box = (await button.boundingBox())!; expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24); }
  await larger.click(); await larger.click(); await expect(field).toHaveValue('10'); await smaller.click(); await expect(field).toHaveValue('9');
  await smaller.focus(); await page.keyboard.press('Enter'); await expect(field).toHaveValue('8');
  // Holding goes on, and stops when it is released.
  const box = (await larger.boundingBox())!; await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down(); await page.waitForTimeout(1100); await page.mouse.up(); const held = Number(await field.inputValue()); expect(held).toBeGreaterThan(12); await page.waitForTimeout(300); await expect(field).toHaveValue(String(held));
  // From 8 to 25 by way of nothing: not 125.
  await field.click(); await field.press('Control+a'); await field.press('Backspace'); await expect(field).toHaveValue(''); await field.pressSequentially('25'); await expect(field).toHaveValue('25'); await field.press('Backspace'); await field.press('Backspace'); await field.blur(); await expect(field).toHaveValue('2');
  await field.fill('999'); await field.blur(); await expect(field).toHaveValue('200'); await expect(larger).toBeDisabled(); await field.fill('1'); await expect(smaller).toBeDisabled();
  await page.getByRole('button', { name: 'Vullen', exact: true }).click(); await expect(larger).toBeDisabled();
});

test('changing the ribbon tab only changes the ribbon', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const zoom = page.locator('.zoom-number'), places = async () => [await zoom.textContent(), ...await Promise.all(['.paint-ribbon', '.document-bar', '.canvas-workspace', 'canvas.input-canvas', '.inspector', '.statusbar'].map(name => page.locator(name).boundingBox()))];
  const corners = (name: string) => page.locator('.ribbon-tabs').getByRole('button', { name, exact: true }).evaluate(element => getComputedStyle(element).borderTopLeftRadius);
  // Where the words are: they stay as well when a tab becomes the active one.
  const words = () => page.locator('.ribbon-tab').evaluateAll(list => list.map(element => { const range = document.createRange(); range.selectNodeContents(element); const { x, y } = range.getBoundingClientRect(); return [Math.round(x * 10), Math.round(y * 10)]; }));
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 900 }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500); const start = await words(); await page.getByRole('slider', { name: 'Zoom' }).fill('63'); await page.waitForTimeout(200); const before = await places(); expect(before[0]).toBe('63%');
    for (const name of ['Afbeelding', 'Beeld', 'Automatisering', 'Start']) { await page.locator('.ribbon-tabs').getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(150); expect(await places(), name).toEqual(before); expect(await corners(name), name).toBe(await corners('Bestand')); if (width === 1440) expect(await words(), name).toEqual(start); }
  }
});

test('the Image tab has its commands in groups', async ({ page }) => {
  await page.goto('/'); await page.locator('.ribbon-tabs').getByRole('button', { name: 'Afbeelding', exact: true }).click();
  await expect(page.getByRole('group', { name: '90° draaien' })).toHaveText('90° draaien'); // two arrows, one text
  const groups = page.locator('.paint-ribbon .ribbon-group'); await expect(groups.locator('.ribbon-group-label')).toHaveText(['Formaat', 'Positie', 'Kleur']);
  for (const [i, names] of [['Bijsnijden', 'Formaat wijzigen'], ['90° links', '90° rechts', 'Horizontaal spiegelen', 'Verticaal spiegelen'], ['Grijswaarden', 'Kleuren omkeren', 'Kleurcorrecties']].entries()) {
    await expect(groups.nth(i).getByRole('button')).toHaveCount(names.length); for (const name of names) await expect(groups.nth(i).getByRole('button', { name, exact: true })).toBeVisible();
  }
});

test('File slides in from the left, and a click next to it only closes it', async ({ page }) => {
  await page.goto('/'); await expect(page.getByText('Concept opgeslagen op dit apparaat', { exact: true })).toBeVisible();
  const file = page.locator('.ribbon-tabs').getByRole('button', { name: 'Bestand', exact: true }), panel = page.getByRole('region', { name: 'Bestand' });
  // Every place it passes, from its first picture on.
  await page.evaluate(() => { const seen: number[] = []; (window as { seen?: number[] }).seen = seen; const look = () => { const box = document.querySelector('.backstage')?.getBoundingClientRect(); if (box) seen.push(Math.round(box.x)); requestAnimationFrame(look); }; look(); });
  await file.click(); await expect(panel).toBeVisible(); await expect(file).toHaveAttribute('aria-expanded', 'true'); await expect.poll(async () => (await panel.boundingBox())!.x).toBe(0); await expect(panel).toBeFocused();
  const seen = await page.evaluate(() => (window as { seen?: number[] }).seen!); expect(seen[0]).toBeLessThan(-100); expect(seen.every((x, i) => i === 0 || x >= seen[i - 1])).toBe(true);
  const box = (await panel.boundingBox())!; expect(Math.round(box.y + box.height)).toBe(1000);
  // Next to it, on the canvas: closed, nothing drawn.
  await page.mouse.click(700, 500); await expect(panel).toHaveCount(0); await expect(page.locator('.history-item')).toHaveCount(0); await expect(file).toBeFocused();
  await file.click(); await expect(panel).toBeVisible(); await page.keyboard.press('Escape'); await expect(panel).toHaveCount(0);
  await file.click(); await panel.getByRole('button', { name: 'Close' }).click(); await expect(panel).toHaveCount(0);
  await file.click(); const event = page.waitForEvent('download'); await panel.getByRole('button', { name: 'SVG exporteren' }).click(); await event; await expect(panel).toHaveCount(0);
  // Without movement for who asks for that.
  await page.emulateMedia({ reducedMotion: 'reduce' }); await file.click(); expect((await panel.boundingBox())!.x).toBe(0);
});
