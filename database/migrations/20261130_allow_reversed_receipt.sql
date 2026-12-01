-- Ejecutar en bases que todavía no admiten el estado anulado.
BEGIN;
ALTER TABLE public.replenishment_followups DROP CONSTRAINT replenishment_followups_status_check;
ALTER TABLE public.replenishment_followups ADD CONSTRAINT replenishment_followups_status_check CHECK (status IN ('pendiente','pospuesto','descartado','recibido','anulado'));
COMMIT;
