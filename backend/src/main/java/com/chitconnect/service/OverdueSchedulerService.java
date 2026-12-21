package com.chitconnect.service;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import java.time.Instant;
import java.time.LocalDate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class OverdueSchedulerService {
    private final StateStoreService store;
    private final CryptoService crypto;

    public OverdueSchedulerService(StateStoreService store, CryptoService crypto) {
        this.store = store;
        this.crypto = crypto;
    }

    @Scheduled(cron = "0 5 0 * * *")
    public void runDailyOverdueAssessment() {
        DatabaseState db = store.getDb();
        String todayIso = LocalDate.now().toString();
        int updated = 0;
        for (MemberInstallment inst : db.memberInstallments) {
            if ("PAID".equals(inst.status) || "UPCOMING".equals(inst.status)) continue;
            TenantSettings settings = db.tenantSettings.stream()
                .filter(s -> inst.tenantId.equals(s.tenantId))
                .findFirst()
                .orElse(null);
            int graceDays = settings != null ? settings.graceDays : 3;
            LocalDate cutoff = LocalDate.parse(inst.dueDate).plusDays(graceDays);
            if (LocalDate.now().isAfter(cutoff) && inst.dueDate.compareTo(todayIso) < 0) {
                ChitGroup grp = db.chitGroups.stream().filter(g -> inst.groupId.equals(g.id)).findFirst().orElse(null);
                long fee = grp != null ? grp.lateFeePaise : (settings != null ? settings.defaultLateFeePaise : 0);
                boolean changed = false;
                if (!"OVERDUE".equals(inst.status)) {
                    inst.status = "OVERDUE";
                    changed = true;
                }
                if (inst.lateFeePaise == 0 && fee > 0) {
                    inst.lateFeePaise = fee;
                    inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
                    changed = true;
                }
                if (changed) {
                    updated++;
                    NotificationItem n = new NotificationItem();
                    n.id = crypto.generateId("ntf");
                    n.tenantId = inst.tenantId;
                    n.userId = inst.userId;
                    n.channel = "IN_APP";
                    n.title = "Installment Overdue";
                    n.message = "Month " + inst.monthNumber + " installment is overdue. Please settle promptly.";
                    n.createdAt = Instant.now().toString();
                    db.notifications.add(0, n);
                }
            }
        }
        if (updated > 0) {
            store.saveDb(db);
            System.out.println("[ChitConnect Scheduler] Marked " + updated + " overdue installments.");
        }
    }
}
