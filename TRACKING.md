# Medição e consentimento

As tags são controladas por `consent.js`, carregado com `defer` em `index.html`.
Não há dependências nem etapa de build. `index.html`, `consent.js` e `contador.js` devem ser publicados juntos.

## Comportamento

- Sem escolha ou com recusa, nenhuma tag da Meta ou do Google é carregada. Só a contagem anônima abaixo funciona.
- O aviso tem somente os botões Aceitar e Recusar, sem caixas de seleção.
- Aceitar habilita o GA4 `G-GRPZG149YM`, o Google Ads `AW-717719624` e o Pixel `2205436053337067`.
- Recusar mantém as duas finalidades desativadas. A escolha pode ser alterada pelo rodapé.
- A personalização de anúncios fica negada e Google Signals fica desativado na configuração local.
- Preferências válidas duram até 180 dias. Aceites do banner antigo são descartados e solicitados novamente.
- O rodapé permite alterar a escolha e acessar a política em qualquer estado.
- Ao retirar uma finalidade ativa, as permissões são atualizadas, cookies conhecidos acessíveis ao site são removidos e a página recarrega para encerrar bibliotecas já carregadas.
- O atendimento pelo WhatsApp funciona independentemente da escolha.
- O vídeo (Mux Player) usa `disable-tracking` e `disable-cookies`: não envia estatísticas ao Mux Data nem grava o cookie `muxData`. Por isso, o painel do Mux não mostra métricas de audiência desta página. Não retirar esses atributos sem passar a pedir autorização.

## Eventos manuais

Após autorização, o clique no WhatsApp envia `whatsapp_click` ao GA4 e, quando a medição de anúncios está autorizada, a conversão `AW-717719624/GsjVCMvGpd0cEMiQntYC` ao Google Ads e `Contact` à Meta.

Essas chamadas não incluem `wa_origem`, `wa_local`, `wa_url`, `content_name` ou `content_category`. Não há recuperação de cliques anteriores ao consentimento. O evento mede a abertura do link, não uma conversa nem um agendamento confirmado.

O Meta Pixel está em Manual Only (`autoConfig: false`) antes da inicialização, para impedir a coleta automática adicional de metadados e botões. Isso não elimina o contexto do endereço da página, dados técnicos coletados pelos fornecedores ou as restrições de saúde.

O contêiner `GTM-NKT3D6HV` e seus fallbacks foram retirados do HTML. As tags diretas mantêm os IDs existentes. Não reintroduzir esse contêiner sem auditar suas tags, consentimentos, parâmetros e possíveis duplicidades.

## Contagem anônima (`contador.js`)

Funciona sem depender da escolha de cookies, porque não identifica ninguém.

- Envia `visita` ao abrir a página e `clique` no primeiro toque em um link do WhatsApp. Toques repetidos na mesma abertura contam 1; atualizar ou voltar para a página não conta visita nova.
- Leva somente o tipo, o código numérico do anúncio (`utm_content`) e a origem (`utm_source`). Não leva o endereço completo, `fbclid`, texto livre ou a mensagem.
- Não usa cookies nem armazenamento do navegador, e o envio é feito sem credenciais.
- Destino: função `lp-contador` do Norteia, que guarda totais por dia, página e anúncio, sem IP nem navegador. Ela só aceita o endereço oficial desta página; prévias da Vercel não são contadas.
- Se o serviço estiver fora do ar, a página e o WhatsApp funcionam normalmente.
- São cliques, não pessoas nem conversas. O total não é enviado à Meta ou ao Google e não substitui as conversões deles.

Não adicionar a este arquivo nada que permita reconhecer a pessoa: nesse caso, a contagem passaria a depender de autorização.

## Verificação local

Requer Node.js 22+ e Chrome ou Edge instalado. É possível indicar outro executável com `CHROME_PATH`.

```powershell
node --test tests/consent.browser.test.cjs
```

Os testes abrem o HTML real em um servidor local e navegador headless. Interceptam todas as requisições externas e substituem as bibliotecas de medição por stubs, sem enviar visitas ou contatos aos fornecedores. Verificam carregamento condicionado, preferências, chamadas e layout do banner; não validam o processamento real pelos fornecedores.

## Validação nas contas após publicação

- Meta: verificar eventos bloqueados, disponibilidade de `Contact` para otimização e recebimento em Eventos de teste. O código não remove a categoria de saúde nem contorna eventos bloqueados.
- Meta: conferir também as configurações de eventos automáticos e de correspondência avançada na conta; esta alteração não edita o painel.
- GA4: revisar medição otimizada (especialmente cliques de saída), configurações remotas de coleta de dados e destinos conectados. Não coletar URLs de WhatsApp com mensagens ou outros dados sensíveis. Os eventos automáticos configurados na conta não são auditados pelos testes locais.
- Google Ads: verificar recebimento da ação de clique e evitar contá-la como agendamento confirmado.
- Tag Assistant e ferramentas de rede: verificar a implementação com as bibliotecas reais após publicar, usando somente dados de teste sem informação de pacientes.

Não há garantia de retirada das restrições por uma correção técnica. Eventos continuam sujeitos às regras e à classificação de cada plataforma.
