import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { gunzipSync } from 'node:zlib';
import { rasterIfcx, rasterAttribute, encodeRasterIfcx, readRasterIfcx } from '../shared/ifcx.js';
import { schemaVersion, schemaVersionOf } from '../shared/schema.js';

test('IFCX and IFCXB embed and restore the exact raster PNG including alpha', async () => {
  const image=createCanvas(2,2);image.getContext('2d').fillRect(0,0,1,1);
  const png=image.toBuffer('image/png');
  const document=rasterIfcx('Raster ✓',2,2,`data:image/png;base64,${png.toString('base64')}`);
  assert.equal(document.schemas[rasterAttribute].value.dataType,'Object');
  // The definition covers exactly the fields Paint writes.
  assert.deepEqual(Object.keys(document.schemas[rasterAttribute].value.objectRestrictions.values).sort(),Object.keys(document.data[0].attributes[rasterAttribute]).sort());
  assert.equal(document.header.openaecSchema,schemaVersion);
  assert.deepEqual(document.imports,[{uri:`https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v${schemaVersion}/openaec.ifcx`}]);
  for(const binary of [false,true]){
    const blob=await encodeRasterIfcx(document,binary),bytes=new Uint8Array(await blob.arrayBuffer());
    if(binary){assert.equal(bytes[0],0x1f);assert.deepEqual([...gunzipSync(bytes).subarray(0,3)],[0xd9,0xd9,0xf7]);}
    const decoded=await readRasterIfcx(bytes);
    assert.equal(decoded.schemaVersion,schemaVersion);
    assert.equal(decoded.name,'Raster ✓');assert.equal(decoded.width,2);assert.equal(decoded.height,2);
    assert.deepEqual(Buffer.from(decoded.bytes!),png);
  }
});

test('IFCX files without a usable schema version still open, and the version falls back to imports',async()=>{
  const uri=`data:image/png;base64,${createCanvas(2,2).toBuffer('image/png').toString('base64')}`,file=rasterIfcx('Old',2,2,uri);
  const {openaecSchema:_,...header}=file.header;
  const read=async(value:object)=>(await readRasterIfcx(new TextEncoder().encode(JSON.stringify(value)))).schemaVersion;
  assert.equal(await read({header,imports:[],schemas:{[rasterAttribute]:{value:{dataType:'Object'}}},data:file.data}),undefined);
  assert.equal(await read({header,data:file.data}),undefined);
  assert.equal(await read({...file,header:{...header,openaecSchema:7},imports:'x'}),undefined);
  assert.equal(await read({...file,header}),schemaVersion);
  assert.equal(schemaVersionOf({header:{openaecSchema:'2027.1.3'},imports:file.imports}),'2027.1.3');
  assert.equal(schemaVersionOf({imports:[null,{uri:'https://example.com/v2026.1.0/openaec.ifcx'}]}),undefined);
});

test('IFCX rejects files it cannot read and PNG dimension mismatches',async()=>{
  const png=createCanvas(2,2).toBuffer('image/png');
  assert.throws(()=>rasterIfcx('Wrong size',3,2,`data:image/png;base64,${png.toString('base64')}`),/dimensions/);
  for(const text of ['','{','[]','{"header":{}}','{"header":{"ifcxVersion":"ifcx_alpha"}}']) await assert.rejects(readRasterIfcx(new TextEncoder().encode(text)));
  const twice=rasterIfcx('Twice',2,2,`data:image/png;base64,${png.toString('base64')}`);
  await assert.rejects(readRasterIfcx(new TextEncoder().encode(JSON.stringify({...twice,data:[...twice.data,{...twice.data[0],path:'other'}]}))),/more than one/);
  await assert.rejects(readRasterIfcx(new Uint8Array([0x1f,0x8b,0,1])),/./);
});
