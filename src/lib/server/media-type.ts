export function mediaType(request: Request) {
 return request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}
