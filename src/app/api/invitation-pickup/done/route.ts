// The invitation pickup's callback. The app's web authentication session
// receives it without loading it; a browser that follows the pickup's
// redirect itself goes on to the home page, so its token goes no further.
export function GET() {
  return new Response(null, {
    status: 307,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      Location: new URL("/", process.env.BETTER_AUTH_URL!).href,
    },
  });
}
