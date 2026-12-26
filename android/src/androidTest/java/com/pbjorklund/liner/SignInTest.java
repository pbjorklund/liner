package com.pbjorklund.liner;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.*;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;

public final class SignInTest {
  private static String value(char c) {
    return new String(new char[64]).replace('\0', c);
  }

  private static void launchTestBrowser(int port, String state, String receipt) {
    android.app.Instrumentation test = InstrumentationRegistry.getInstrumentation();
    Intent main = new Intent(test.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    Activity activity = test.startActivitySync(main);
    Uri link = Uri.parse("http://127.0.0.1:" + port + "/liner/" + state + "/" + receipt);
    activity.startActivity(new Intent(Intent.ACTION_VIEW, link)
        .setClassName("org.chromium.webview_shell", "org.chromium.webview_shell.WebViewBrowserActivity"));
  }

  @Test
  public void cancelStopsBothAQueuedLoginAndAnOpenListener() throws Exception {
    GeniusLogin login = new GeniusLogin();
    long queued = login.generation();
    login.cancel();
    try (ServerSocket socket = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))) {
      try {
        login.start(socket, queued);
        fail("A cancelled login started");
      } catch (Genius.UserError expected) {
        assertTrue(expected.getMessage().contains("cancelled"));
      }
      login.start(socket, login.generation());
      assertFalse(socket.isClosed());
      login.cancel();
      assertTrue(socket.isClosed());
    }
  }

  @Test(timeout = 18000)
  public void nativeSignInBindsTheBrowserAndExchangesOnlyOnce() throws Exception {
    String origin = "https://login.example.test";
    String state = value('a'), receipt = value('b'), proof = value('c');
    InetAddress address = InetAddress.getByName("127.0.0.1");
    try (ServerSocket listener = new ServerSocket(0, 4, address)) {
      int port = listener.getLocalPort();
      boolean systemBrowser = "webview-shell".equals(InstrumentationRegistry.getArguments().getString("linerBrowser"));
      int[] calls = {0};
      CompletableFuture<String> page = new CompletableFuture<>();
      GeniusLogin.Broker broker = (path, data) -> {
        if (++calls[0] == 1) {
          assertEquals("/v1/start", path);
          assertEquals(port, data.getInt("port"));
          String auth = "https://api.genius.com/oauth/authorize?client_id=fixture&response_type=code&redirect_uri="
              + Uri.encode(origin + "/callback") + "&state=" + state + "&scope=";
          return new JSONObject().put("authorize", auth).put("proof", proof).put("state", state);
        }
        assertEquals("/v1/finish", path);
        assertEquals(proof, data.getString("proof"));
        assertEquals(receipt, data.getString("receipt"));
        assertEquals(state, data.getString("state"));
        return new JSONObject().put("access_token", "synthetic-user");
      };
      String token = GeniusLogin.exchange(origin, listener, broker, url -> {
        assertFalse(url.toString().contains(proof));
        assertEquals(state, url.getQueryParameter("state"));
        if (systemBrowser) {
          launchTestBrowser(port,state,receipt);
          return;
        }
        new Thread(() -> {
          try (Socket browser = new Socket(address, port)) {
            browser.setSoTimeout(3000);
            String get = "GET /liner/" + state + "/" + receipt + " HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\n\r\n";
            browser.getOutputStream().write(get.getBytes(UTF_8));
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            int b;
            while ((b = browser.getInputStream().read()) >= 0) output.write(b);
            page.complete(output.toString(UTF_8.name()));
          } catch (Exception e) {
            page.completeExceptionally(e);
          }
        }).start();
      });
      assertEquals("synthetic-user", token);
      assertEquals(2, calls[0]);
      if (systemBrowser) return;
      String body = page.get(4, TimeUnit.SECONDS);
      assertTrue(body.startsWith("HTTP/1.1 200 OK"));
      for (String secret : new String[]{token, receipt, state, proof}) assertFalse(body.contains(secret));
    }
  }
}
