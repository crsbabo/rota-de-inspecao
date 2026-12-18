# Resumo diário de inspeções por e-mail

Em **Administrador → Relatório**, a opção fica disponível assim que o remetente estiver autorizado. Ela começa desligada. A rotina envia um resumo nos dias úteis quando há inspeções para o dia ou em atraso. Os testes manuais de push não disparam e-mail.

Para ativar o serviço, verifique o domínio remetente no Resend e configure no GitHub Actions o segredo `RESEND_API_KEY`, a variável `ADMIN_EMAIL_FROM` e o segredo `ADMIN_EMAIL_TO`. O destinatário precisa corresponder ao e-mail da conta administrativa no Firebase Authentication. A conta de serviço do agendamento precisa conseguir consultar esse usuário e gravar o controle de envio no Firestore.

Após validar a configuração, um operador com acesso administrativo ao Firebase deve gravar `ready: true` no documento `notificationSettings/adminEmailTransport`. Nenhuma chave de e-mail deve ser armazenada no Firestore nem no aplicativo.
