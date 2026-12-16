// CloudFront Function (viewer request) on the app's default behaviour: the
// SPA fallback. A path without a file extension (a client-side route) gets
// index.html. It only runs on the S3 behaviour, never on /api/* or /v2/*, so
// the server's 401s and 404s reach the app unchanged.
// eslint-disable-next-line no-unused-vars
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var last = uri.substring(uri.lastIndexOf("/") + 1);
  if (last.indexOf(".") === -1) {
    request.uri = "/index.html";
  }
  return request;
}
