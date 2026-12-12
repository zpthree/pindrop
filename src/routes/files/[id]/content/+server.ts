import {readUpload} from '#lib/server/uploads.ts';
export async function GET(event){
 const {file}=await readUpload(event,true);
 return new Response(new Uint8Array(file.bytes.buffer),{headers:{'Content-Type':file.type,'Content-Length':String(file.size),'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox",'X-Robots-Tag':'noindex, nofollow'}});
}
