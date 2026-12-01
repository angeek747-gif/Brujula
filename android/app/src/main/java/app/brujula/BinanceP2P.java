package app.brujula;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Precio USDT/VES en Binance P2P: mediana de los primeros anuncios de comerciantes. */
final class BinanceP2P {
    private static final String URL_SEARCH = "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search";

    private BinanceP2P() { }

    /** @param tradeType "BUY" (lo que pagas al comprar USDT) o "SELL" (lo que te dan al venderlo). */
    static double median(String tradeType) throws Exception {
        String body = "{\"fiat\":\"VES\",\"asset\":\"USDT\",\"tradeType\":\"" + tradeType
                + "\",\"page\":1,\"rows\":15,\"payTypes\":[],\"publisherType\":\"merchant\",\"countries\":[]}";
        HttpURLConnection c = (HttpURLConnection) new URL(URL_SEARCH).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("User-Agent", "Mozilla/5.0 BrujulaApp");
        try (OutputStream os = c.getOutputStream()) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
        } finally {
            c.disconnect();
        }
        JSONArray data = new JSONObject(sb.toString()).getJSONArray("data");
        List<Double> prices = new ArrayList<>();
        for (int i = 0; i < data.length(); i++) {
            double p = data.getJSONObject(i).getJSONObject("adv").optDouble("price", 0);
            if (p > 0) prices.add(p);
        }
        if (prices.size() < 3) throw new Exception("Pocos anuncios");
        Collections.sort(prices);
        int n = prices.size();
        return n % 2 == 1 ? prices.get(n / 2) : (prices.get(n / 2 - 1) + prices.get(n / 2)) / 2.0;
    }
}
