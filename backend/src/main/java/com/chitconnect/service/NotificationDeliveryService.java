package com.chitconnect.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class NotificationDeliveryService {
    private final String smsApiKey;
    private final String whatsappToken;
    private final HttpClient http = HttpClient.newHttpClient();

    public NotificationDeliveryService(
        @Value("${SMS_PROVIDER_API_KEY:}") String smsApiKey,
        @Value("${WHATSAPP_API_TOKEN:}") String whatsappToken
    ) {
        this.smsApiKey = smsApiKey != null ? smsApiKey.trim() : "";
        this.whatsappToken = whatsappToken != null ? whatsappToken.trim() : "";
    }

    public String dispatchReminder(String phone, String message) {
        if (!whatsappToken.isEmpty() && !phone.isEmpty()) {
            try {
                HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://graph.facebook.com/v20.0/me/messages"))
                    .header("Authorization", "Bearer " + whatsappToken)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(
                        "{\"messaging_product\":\"whatsapp\",\"to\":\"" + phone + "\",\"type\":\"text\",\"text\":{\"body\":\"" + message.replace("\"", "'") + "\"}}"
                    ))
                    .build();
                HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 200 && res.statusCode() < 300) {
                    return "WHATSAPP_API";
                }
            } catch (Exception ignored) {
            }
        }
        if (!smsApiKey.isEmpty() && !phone.isEmpty()) {
            return "SMS_GATEWAY_CONFIGURED";
        }
        System.out.println("[ChitConnect Notification Dev Adapter] To=" + phone + " | " + message);
        return "DEV_LOGGING_ADAPTER";
    }
}
