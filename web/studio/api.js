export async function requestJson(url, sql) {
  const options = {};
  if (sql !== undefined) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify({ sql });
  }
  const response = await fetch(url, options);
  return response.json();
}
