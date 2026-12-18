# Migração do acesso

O Firebase Authentication usa e-mail e senha. Cada ID do Authentication aponta para o nome de usuário existente em `accessProfiles/{uid}`. Uma conta administrativa pode ter um perfil técnico adicional, selecionável pelo cabeçalho. Essa conta continua autorizada a administrar o banco enquanto estiver no modo técnico. Os nomes de usuário continuam identificando técnicos nas atribuições, notificações e no histórico.

## Homologação

Execute os emuladores de Authentication e Firestore em um projeto de demonstração, com Node, Java e Firebase CLI disponíveis:

```sh
firebase emulators:exec --project demo-rota-inspecao --only auth,firestore "node --test tests/firestore-emulator.test.js"
node --test tests/app.test.js
```

Para testar a tela, sirva a pasta em localhost e abra o aplicativo com `?emulador` na URL. Use somente contas e dados fictícios. O modo local de homologação encaminha login e banco aos emuladores e desativa o envio de notificações.

Em um projeto separado de homologação, teste a entrega real do e-mail de primeiro acesso, login e recuperação de senha. Confira também cadastro de uma atividade fictícia, leitura do QR Code, registro no Histórico, próxima data e notificação em um aparelho de teste.

## Virada de produção

1. Confirme as regras atualmente publicadas e faça um backup restrito das coleções. Proteja o backup, pois ele pode conter credenciais antigas.
2. Prepare uma janela de manutenção. A publicação das novas regras e do novo frontend deve ocorrer na mesma janela, pois o cliente antigo depende do controle de acesso anterior.
3. Ative E-mail/senha em Firebase Authentication. Com o SDK Admin e credenciais de aplicação do projeto correto, execute `scripts/provisionar-acesso.js` para cada conta autorizada, usando projeto, nome de usuário, e-mail, papel e nome. Para uma conta de administrador com um perfil técnico adicional, passe o nome de usuário desse técnico como último argumento. O script usa o mesmo identificador em novas tentativas. As senhas antigas devem ser descartadas na virada.
4. Publique as regras e o frontend sem reativar o login anterior. Após publicar as regras, remova as senhas antigas de todos os perfis e as chaves legadas restantes dos documentos com acesso administrativo.
5. Valide o login administrativo e técnico antes de liberar o uso em campo. Confirme no Firestore que a conta técnica acessa apenas suas atribuições. Os titulares solicitam o link pela opção de primeiro acesso, e cada técnico testa as notificações no próprio aparelho.

A validação do QR é feita pela interface. As regras verificam quem pode registrar uma inspeção e exigem a atualização da atividade junto do registro no histórico.
