-- Reejecutable. El slug sintético no representa ninguna clínica del catálogo.
INSERT INTO admin_overrides (
  clinic_slug, is_temporarily_closed, override_status_text, revision, active
) VALUES ('lab-clinica-sintetica', 1, 'SIMULACIÓN · cierre de prueba', 1, 1)
ON CONFLICT (clinic_slug) DO NOTHING;
