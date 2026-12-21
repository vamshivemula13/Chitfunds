package com.chitconnect;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * ChitConnect Multi-Organizer Chit Fund Management SaaS Platform.
 * Strictly supports two business-facing roles: ADMIN and CUSTOMER.
 */
@SpringBootApplication
@EnableScheduling
public class ChitConnectApplication {
    public static void main(String[] args) {
        SpringApplication.run(ChitConnectApplication.class, args);
    }
}
