package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import java.io.*;
import java.net.*;
import org.json.*;

/** Keep sign-in proofs and tokens on the native side of the WebView bridge. */
final class GeniusLogin {
  private static final String BASE = BuildConfig.GENIUS_ORIGIN;
  private static final String UNAVAILABLE = "Genius sign-in is unavailable. Try again later.";
  private volatile ServerSocket listener;
  private long generation;

  static boolean ready() {
    return BASE.matches("https://[a-z0-9.-]+[.][a-z]{2,}");
  }
  synchronized long generation() { return generation; }
  synchronized void cancel() {
    generation++;
    if (listener == null) return;
    try {
      listener.close();
    } catch (IOException ignored) {
      // The socket may already have closed on timeout.
    }
  }
  synchronized void start(ServerSocket socket, long queued) throws Genius.UserError {
    if (queued != generation) throw new Genius.UserError("Sign-in cancelled.");
    if (listener != null) throw new Genius.UserError("A sign-in is already in progress.");
    listener = socket;
  }
  private static void active(ServerSocket socket) throws Genius.UserError {
    if (socket.isClosed() || Thread.currentThread().isInterrupted())
      throw new Genius.UserError("Sign-in cancelled.");
  }
  static boolean trusted(Uri uri, String state, String origin) {
    return state.matches("[0-9a-f]{64}") && "https".equals(uri.getScheme())
        && "api.genius.com".equals(uri.getEncodedAuthority())
        && "/oauth/authorize".equals(uri.getEncodedPath()) && uri.getFragment() == null
        && uri.getQueryParameterNames().size() == 5 && uri.getEncodedQuery().split("&").length == 5
        && state.equals(uri.getQueryParameter("state"))
        && (origin + "/callback").equals(uri.getQueryParameter("redirect_uri"))
        && "code".equals(uri.getQueryParameter("response_type"))
        && "".equals(uri.getQueryParameter("scope"))
        && uri.getQueryParameter("client_id") != null && !uri.getQueryParameter("client_id").isEmpty();
  }
  private static JSONObject post(String path, JSONObject data) throws Exception {
    HttpURLConnection conn = (HttpURLConnection) new URL(BASE + path).openConnection();
    try {
      conn.setInstanceFollowRedirects(false);
      conn.setUseCaches(false);
      conn.setConnectTimeout(10000);
      conn.setReadTimeout(15000);
      conn.setRequestMethod("POST");
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setDoOutput(true);
      byte[] payload = data.toString().getBytes(UTF_8);
      conn.setFixedLengthStreamingMode(payload.length);
      try (OutputStream out = conn.getOutputStream()) {
        out.write(payload);
      }
      switch (conn.getResponseCode()) {
        case 200: break;
        case 403: throw new Genius.UserError("Sign-in cancelled.");
        case 410: throw new Genius.UserError("Sign-in expired. Start again in Liner.");
        case 429: throw new Genius.UserError("Too many sign-in requests. Try again later.");
        default: throw new Genius.UserError(UNAVAILABLE);
      }
      try (InputStream input = conn.getInputStream()) {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] chunk = new byte[2048];
        int n;
        while ((n = input.read(chunk)) != -1) {
          if (body.size() + n > 16384) throw new Genius.UserError(UNAVAILABLE);
          body.write(chunk, 0, n);
        }
        return new JSONObject(body.toString(UTF_8.name()));
      }
    } finally {
      conn.disconnect();
    }
  }

  static String receipt(String request, String state, int port) {
    String[] lines = request.split("\r\n");
    String prefix = "GET /liner/" + state + "/";
    if (lines.length < 2 || !lines[0].startsWith(prefix)) return null;
    String end = lines[0].substring(prefix.length());
    if (!end.matches("[0-9a-f]{64} HTTP/1[.]1")) return null;
    for (String line : lines)
      if (line.equalsIgnoreCase("Host: 127.0.0.1:" + port)) return end.substring(0, 64);
    return null;
  }
  private static String readReply(Socket browser, String state, int port) throws IOException {
    browser.setSoTimeout(1000);
    InputStream input = new BufferedInputStream(browser.getInputStream());
    StringBuilder headers = new StringBuilder();
    long end = SystemClock.elapsedRealtime() + 1500;
    while (headers.length() < 8192 && SystemClock.elapsedRealtime() < end) {
      int next = input.read();
      if (next < 0) return null;
      headers.append((char) next);
      if (next != '\n' || headers.length() < 4 || !headers.substring(headers.length() - 4).equals("\r\n\r\n")) continue;
      String reply = receipt(headers.toString(), state, port);
      String message = reply == null ? "Not found." : "Return to Liner to finish signing in. You can close this tab.";
      String status = reply == null ? "404 Not Found" : "200 OK";
      browser.getOutputStream().write(("HTTP/1.1 " + status + "\r\nContent-Type: text/plain; charset=utf-8\r\n"
          + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n" + message).getBytes(UTF_8));
      return reply;
    }
    return null;
  }
  private static String waitForBrowser(ServerSocket server, String state) throws Exception {
    long end = SystemClock.elapsedRealtime() + 180000;
    server.setSoTimeout(1000);
    while (SystemClock.elapsedRealtime() < end) {
      active(server);
      try (Socket browser = server.accept()) {
        String reply = readReply(browser,state,server.getLocalPort());
        if (reply != null) return reply;
      } catch (SocketTimeoutException ignored) {
        // Continue waiting for the real callback if a browser preconnects.
      }
    }
    throw new Genius.UserError("Sign-in expired. Start again in Liner.");
  }
  interface Broker {
    JSONObject request(String path, JSONObject data) throws Exception;
  }
  interface Browser {
    void open(Uri uri) throws Exception;
  }
  static String exchange(String origin, ServerSocket socket, Broker broker, Browser browser) throws Exception {
    JSONObject flow = broker.request("/v1/start", new JSONObject().put("port", socket.getLocalPort()));
    String state = flow.getString("state"), proof = flow.getString("proof");
    Uri uri = Uri.parse(flow.getString("authorize"));
    if (!proof.matches("[0-9a-f]{64}") || !trusted(uri, state, origin)) throw new Genius.UserError(UNAVAILABLE);
    active(socket);
    browser.open(uri);
    String ticket = waitForBrowser(socket,state);
    active(socket);
    JSONObject result = broker.request("/v1/finish", new JSONObject()
        .put("state",state).put("proof",proof).put("receipt",ticket));
    active(socket);
    return result.getString("access_token");
  }
  private void authorize(Activity activity, ServerSocket socket) throws Exception {
    String token = exchange(BASE, socket, GeniusLogin::post, uri -> activity.startActivity(
        new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)));
    Genius.verify(token);
    synchronized (this) {
      active(socket);
      Token.save(activity.getSharedPreferences("genius", Context.MODE_PRIVATE),token);
    }
  }
  boolean signIn(Activity activity, long queued) throws Exception {
    if (!ready()) throw new Genius.UserError("Browser sign-in is not configured in this build.");
    try (ServerSocket socket = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))) {
      start(socket, queued);
      try {
        authorize(activity,socket);
        return true;
      } catch (IOException | JSONException e) {
        active(socket);
        throw new Genius.UserError(UNAVAILABLE);
      } finally {
        listener = null;
      }
    }
  }
}
