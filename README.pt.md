# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | **Português** | [Русский](./README.ru.md)

> **A família switchman**, mesmo autor, mesma orquestração: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (o original para OpenCode) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (o port para ZCode) · **dsh-switchman** (este repositório, a edição DeepSeek Harness).

![dsh-switchman — o nível de água do contexto comanda o switchman, que desvia a rota](docs/assets/hero.svg)

> Contexto no medidor: cada tarefa encontra sozinha a faixa certa.

## Por que você precisa disso

Se você trabalha com o DSH, com o tempo esbarra em duas coisas: a sessão fica cada vez mais pesada — o histórico empurra o contexto para centenas de milhares de tokens, o modelo começa a esquecer, fica lento e caro, e o /compact manual compacta perdendo detalhes no processo; e o modelo principal faz tudo sozinho — consultar um arquivo, rodar um teste, conferir dados: é sempre ele que mastiga tudo, lento e caro, sendo que a maior parte desse trabalho caberia a um modelo barato.

dsh-switchman é um plugin para o [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Depois de instalado, o modelo principal continua trabalhando por conta própria — só que com mais critério: escolhe as brigas dele, manda os serviços pequenos para faixas baratas e deixa o roteamento por intenção aterrissar o urgente ou o difícil no modelo certo, reservando para si só o que realmente merece um toque pessoal; descarta o inchado e destila o essencial — as partes já digeridas da conversa se dobram em resumos compactos enquanto o nível de água mede cada gasto, e o contexto viaja sempre leve; e quando delegar é realmente justificado — higiene de contexto, uma segunda perspectiva ou o seu pedido explícito —, pode trazer colegas permanentes a bordo para dividir o trabalho num quadro compartilhado enquanto ele se reserva ao despacho e à aceitação; nunca forma uma equipe só porque há muito a fazer. Não é um modelo novo: é um regulamento de despacho plugado ao DSH mais uma interface de configuração. Em concreto, ele faz dez coisas:

**1. Trim automático do contexto: a sessão fica mais longa, o custo fica plano.** Um `/compact` manual faz você esperar, perde detalhes e atravessa a cache de prompt do fornecedor. O motor de trim automatiza tudo isso: as partes já digeridas da conversa são dobradas em resumos deterministas e compactos nas fronteiras de inatividade (quem escreve é um side model; sob pressão de emergência a dobra é mecânica, sem chamada de modelo), e a partir daí cada requisição de saída é reconstruída a partir do estado das dobras — blocos de resumo substituem as partes dobradas, a cauda viva fica palavra por palavra. O log de sessão salvo nunca é reescrito, e nada toca o stream em pleno curso. As dobras são só append e a reconstrução é determinística: o prefixo serializado fica idêntico byte a byte entre dobras e a cache do fornecedor continua acertando; qualquer falha interna cai em fail-open para o repasse transparente — nunca uma requisição quebrada. Quatro níveis totalmente automáticos (crescimento / linha de orçamento / pressão / emergência), mais um modo advisory em que o próprio modelo dobra — a mecânica está no fim, na seção “Trim automático do contexto”.

**2. Nível de água do contexto: sessões longas não estouram.** A cada turno ele conta os tokens da sessão em tempo real, e três limiares apertam em degraus: 80k (soft, ajustável) lembra que “é hora de delegar”; 100k (hard) aperta o orçamento de leitura por chamada e empurra para encerrar; 200k (force) dispara o handover automático — escrita do documento de handover (o log de sessão append-only é a cópia completa), contexto compactado, sessão despertada para continuar: a tarefa não cai no meio. Nem os subagents em segundo plano que ainda estiverem rodando no momento da entrega se perdem: id, descrição da tarefa e caminho do relatório vão para o documento de handover, e a sessão retomada sabe onde coletar os relatórios em vez de despachar o mesmo trabalho de novo; cada subagent enviado carrega ainda um teto próprio e independente e, ao atingi-lo, sai depois de escrever o resumo HANDOFF. O nível lê a visão depois do trim — o que o modelo realmente vê —, então uma sessão muito dobrada não fica mais presa nos limiares altos. Se o automático não estiver do seu jeito: `/ctx-pause` interrompe todas as ações (a medição continua), `/ctx-resume` retoma a qualquer momento — e depois de reiniciar volta sozinho; `/ctx-handover` dispara sob demanda o mesmo handover, sem esperar o teto.

**3. Roteamento por intenção: chega a mensagem, o modelo toma seu posto.** Ao escolher “Auto (roteamento por intenção)” para a sessão, cada mensagem do usuário passa primeiro por um pequeno modelo classificador, que a faz aterrissar no candidato mais adequado — cada candidato traz uma nota de capacidades de uma linha para orientar a escolha. A decisão vale para o turno: se a confiança não chega ou a janela de cache ainda está aberta, o modelo atual permanece (a cache de prompt dele segue rendendo); só se troca quando a confiança sobra ou o modelo atual não está entre os candidatos. A troca acontece em silêncio na camada de chamada — nenhum barulho de “modelo trocado” na sessão — enquanto um chip acima da caixa de entrada mostra rota e confiança em tempo real. Como classificador servem tanto pequenos modelos de decisão quanto modelos de chat genéricos; candidatos, limiares e janela de cache ficam sempre a uma página de configurações de distância.

**4. Modo Agent Teams: do trabalho solo para comandar uma equipe.** Ligado por padrão: a doutrina de equipe vem ativa desde a instalação; para voltar ao despacho leve via subagent, basta desligar. Na página de configurações, duas chaves independentes: **Modo Agent Teams** — ao ligar, injeta a doutrina de equipe (orquestração self-first: o trabalho fica por padrão nesta sessão e só é delegado por higiene de contexto ou para uma segunda perspectiva + verificação em níveis + disciplina do quadro de tarefas compartilhado) e habilita automaticamente os Agent Teams do DSH: o modelo principal pode recrutar colegas permanentes (`spawn_teammate`), despachar trabalho para o quadro compartilhado (`team_task_*`) e trocar mensagens com eles. Há uma disciplina clara sobre quando formar a equipe: cada turno é avaliado contra três etiquetas estruturais de restrição — subtarefas paralelizáveis, fronteiras de permissão, lacunas de capacidade — e com pelo menos duas a precondição estrutural para uma equipe permanente fica satisfeita — decidir se delega continua sendo papel da regra self-first, e delegando, a equipe é o canal preferido; caso contrário, o despacho via subagent continua sendo o caminho padrão quando uma delegação se justifica e equipes só se formam por pedido explícito; o peso da tarefa, o volume de leitura e a pressão de contexto nunca são motivos para delegar. Desligando a chave de novo, as cláusulas de equipe somem sem resíduo, e as ferramentas de equipe nas sessões em andamento não são recolhidas. **Sincronização da whitelist de modelos de subagent** — o DSH tem uma whitelist de autorização “Permitir que os agents escolham modelos para os subagents”: rotas escolhidas nos pools mas não autorizadas são recusadas quando o modelo principal as nomeia explicitamente (no modo equipe, são marcadas com ⚠). Com esta chave ligada, a união dos seis pools é gravada de uma vez nessa whitelist — sem configurar dos dois lados: o switchman é a única fonte da verdade. A whitelist vale como snapshot por “nova sessão”: a sincronização só alcança as sessões abertas depois.

**5. Seis pools de despacho: a cada trabalho, o seu modelo.** Pool leve (economy, trabalho pequeno em lote), pool mecânico (mechanical, reescritas de molde), pool principal (main, codificação do dia a dia), pool difícil (hard, raciocínio pesado e refatoração em grande escala), pool multimodal (vision, leitura de imagens), pool de revisão (review, verificação independente). Na página de configurações você marca os candidatos, ordena as prioridades (com níveis opcionais S/A/B/C) e fixa um reasoning effort por rota — o dropdown lista os níveis que aquele modelo realmente suporta, não três níveis genéricos. A cada turno, o prompt do modelo principal carrega uma tabela de recomendações `[SWITCHMAN:POOLS]`: o trabalho é despachado seguindo a tabela. O modo de execução tem três estados: off / advice / enforce (enforce = modelos fora do pool são recusados na hora).

**6. Preferências de idioma: pergunta uma vez, lembra para sempre.** Um dropdown para cada um dos três idiomas — respostas, comentários de código, documentos — com escopo à escolha: global ou por projeto (`.switchman/lang.json`). Pode deixar em branco: no primeiro uso perguntam uma vez, no idioma da interface do DSH, e daí em diante toda sessão segue sozinha.

**7. Idioma da interface: o plugin também fala o seu idioma.** No topo da página de configurações entra uma nova seção “Interface” com um dropdown “Idioma da interface” (chave de configuração `uiLocale`): Automático (segue o idioma do app DeepSeek Harness; chinês simplificado por padrão) ou qualquer um dos idiomas da interface do plugin, sempre pelo endônimo, nunca traduzido. Ele troca só a interface do próprio plugin — o badge do cabeçalho, o painel da página inicial e a página de configurações —, não o idioma do app DSH: a prévia é imediata, sem reinício; ao salvar, a escolha fica guardada; o próximo início a restaura; qualquer falha volta ao idioma do app; e todos os dicionários vêm dentro do bundle, sem download.

**8. Verificação em níveis: mudou, testa.** Alterações acima de 20 linhas vão para um tester validar; acima de 300 linhas, ou quando tocam lógica central / segurança / consistência de dados, entra também um reviewer com revisão independente. O modelo do reviewer é escolhido ancorando no modelo do “agent que escreveu o diff”, evitando-o sempre que possível; se no pool não dá para evitá-lo, a conclusão declara DOWNGRADED. Basta dizer “não use equipes” e ele volta na hora a trabalhar sozinho.

**9. `/vision`: até modelo somente texto lida com imagens.** Quando o modelo principal não sabe ler imagens, o DSH recusa na entrada as mensagens que as trazem. Você anexa a imagem e digita `/vision onde está o erro nesta imagem`: a imagem é entregue à leitura de um modelo do pool multimodal, e a conclusão volta para a sessão atual. Acima da caixa de entrada aparece antes o aviso “o modelo atual não suporta leitura de imagens”; se um envio direto da imagem for recusado, a mensagem é reescrita uma vez para `/vision` e reenviada sozinha, sem precisar refazer à mão; sem pool multimodal configurado, o comando recusa e indica como configurar.

**10. Feedback corretivo de edições falhadas: a edição que falha se explica sozinha.** Quando uma substituição literal (`edit` / `str_replace_editor`) falha com “old_str não encontrado” ou “corresponde várias vezes”, o plugin diagnostica o arquivo no ato (somente leitura, nunca escreve), intercepta o erro nativo e o substitui por feedback autocorretivo: se o old_str realmente sumiu (o arquivo mudou desde a leitura) ou se foi enganado por espaço final / deriva de indentação (com a âncora exata para corrigir); em correspondências múltiplas, cada ocorrência é citada com número de linha e trechos delimitados; a ferramenta `edit` recebe ainda a dica de `replace_all`; e após a terceira falha do mesmo tipo no mesmo arquivo entra a linha “mude de estratégia”. Ligado por padrão (`editFeedbackEnabled`); o diagnóstico é de melhor esforço — qualquer falha interna deixa passar o erro nativo intacto.

Só um modelo? Ainda vale a pena instalar — trim automático, controle do nível de água e verificação em níveis não ligam para quantos modelos você tem, e sessões longas de modelo único se beneficiam do mesmo jeito. O roteamento por intenção só faz sentido com vários candidatos de modelo: deixe desligado até ampliar o elenco.

## Skills embutidas

- **db-query** — verificação somente leitura em MySQL/Redis: rode SQL para checar registros, chaves de cache / TTLs, consistência entre stores. Recusa qualquer escrita. Inicialização no primeiro uso (veja abaixo).
- **git-commit-message** — texto de commit dentro das convenções. Só texto; nunca toca no git.
- **requirement-docs** — uma especificação única para requisitos / PRD / documentos de design, arquivada em `docs/requirements-and-design/`.

## Início rápido

1. **Instale** — de qualquer sessão de agent, ou pelo gerenciador de plugins Web:

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   ou de um checkout local (link; rode `remove_bundle` + `install_bundle` novamente depois de puxar as mudanças):

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   ou pelo terminal via CLI `dsh` — escolha o perfil que corresponde a como você executa o DSH:

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # app desktop
   ```

2. **Reinicie o DSH** — feche o app por completo e reabra (recarregar a página não basta), para que a tabela de módulos do cliente reconheça o bundle.

3. **Configure** — Configurações → dsh-switchman, ou a entrada “Switchman” na barra lateral da página inicial. A configuração cabe numa página só; ela é esta — um passeio de cima a baixo e está pronto:

   ![Visão completa da página de configuração do dsh-switchman: idioma da interface, preferências de idioma, seis pools de despacho, ranking de capacidade e modo de execução, chaves de equipe, nível de água do contexto e comandos](docs/assets/conf-interface-pt.png)

   - **Interface** — o idioma da interface do próprio plugin. Na captura está selecionado “Português”: é a prévia imediata, a página inteira troca na hora; por padrão fica “Automático”, que segue o idioma do app DSH. A escolha fica guardada ao salvar, e dá para voltar a “Automático” a qualquer momento.
   - **Idioma** — o idioma do que o agente produz. O escopo na captura é “Global (este perfil)” (dá para ser por projeto também, cada um lê o próprio `.switchman/lang.json`); os três dropdowns de respostas / comentários de código / documentos estão todos fixados em “Português (pt)”, cada um com uma linha de status “Atual: …” embaixo. Pode deixar tudo em branco: no primeiro uso perguntam uma vez e fica guardado.
   - **Pools de despacho** — seis cards em duas fileiras de três: em cima leve / mecânico / principal; embaixo difícil / multimodal / revisão. Em cada card você marca os candidatos agrupados por provider; marque “ordem manual” e ele vira uma lista de prioridade numerada, reordenável com ↑ ↓ ✕; ao lado de cada rota dá para fixar o reasoning effort (padrão “seguir a faixa”). A linha de resumo no topo se atualiza em tempo real; na captura: “4/6 pools configurados · 2 no ranking · modo advice”.
   - **Ranking de capacidade + modo de execução** — a união dos modelos escolhidos nos seis pools, ordenada por capacidade com os mais fortes na frente (na captura glm-5.3 ancorado em S e glm-5.3-flash ancorado em A); dá para reordenar e cortar; o modo de execução vai de advice / enforce (enforce = modelos fora do pool são recusados na hora).
   - **Equipe de agentes** — as duas chaves, modo equipe e sincronização da whitelist, começam ligadas; na captura estão ligadas, e abaixo de cada uma há uma linha de status de sincronização.
   - **Nível de água do contexto** — os três limiares (na captura 80000 / 100000 / 200000), o orçamento de leitura por chamada (3500), o comportamento do limiar hard (deixa passar com limitação / bloqueia), a chave do handover automático e o teto independente dos subagents ficam todos nesta área. Uma linha de comandos embaixo: `/ctx-pause` pausa as intervenções · `/ctx-resume` retoma · `/ctx-handover` escreve o documento e entrega na hora (ele conduz a sessão até o limite de inatividade antes de compactar: o resultado pode levar alguns minutos).
   - **Roteamento por intenção** — a chave mestra, a rota do modelo pequeno do classificador, o tipo de classificador (chat / systemone), a lista de candidatos independente (cada um com sua nota de capacidade), janela de cache / limiar de confiança / timeout / orçamento de histórico e um modelo de fallback opcional. Ligado, o seletor de modelos ganha a entrada localizada “Automático (roteamento por intenção)” e acima da caixa de entrada aparece o chip com o modelo roteado e a confiança.

4. **Verifique** — no cabeçalho da sessão aparece o badge ⚡ “Delegação autônoma” (ao lado, o ◇ mostra o modelo da sessão atual); ou pergunte direto ao modelo “qual é o título da última seção do seu system prompt?” — a resposta deve mencionar a doutrina dsh-switchman.

**Inicialização do db-query no primeiro uso** (as dependências dos scripts vivem dentro do diretório da skill, sem sujar o projeto):

```bash
bash <install-dir>/skills/db-query/scripts/setup.sh
```

**Dicas de escolha do classificador:** para rodar o modelo de decisão localmente, o recomendado é servir `d3:4b-mxfp8` com Ollama: escolha o tipo de classificador “endpoint de decisão (systemone)”, preencha o endpoint com `http://127.0.0.1:11434/v1/systemone` e coloque `d3:4b-mxfp8` como nome do modelo. Se preferir o classificador de chat do catálogo LLM, aposte em um modelo pequeno na nuvem, ou em um modelo local pequeno sem capacidade de pensamento (raciocínio): desligar o pensamento reduz ao mesmo tempo a latência e a taxa de falhas por timeout de classificação.

## Configuração padrão

Estes são todos os valores logo depois de uma instalação nova (fonte autoritativa: o esquema zod em `host/config.js`).

**Interface e idiomas**: `uiLocale` = `zh` (chinês simplificado; `auto` segue o idioma do app DSH); `langScope` = `project`; `langConversation` = `zh-CN`; `langComments/Docs` = vazios (valor de fábrica; se vazio, pergunta uma vez na primeira sessão e fica guardado; o idioma de comentários e documentos segue o da conversa).

**Pools de despacho**: as seis faixas (economy/mechanical/main/hard/vision/review) começam sem candidatos (= os modelos padrão do sistema, sem intervenção); ordem manual e effort fixado desligados/vazios; `dispatchEnforce` = `advice` (só aconselha, não obriga).

**Nível de água do contexto**: soft `80000` / hard `100000` / force `200000` tokens; orçamento de leitura por chamada `3500`; comportamento ao estourar o orçamento `cap` (corta e avisa); `wmAutoHandover` = ligado (no force, escrita do documento de handover + compactação automáticas); o teto dos subagents = ligado (200k compartilhadas).

**Agent Teams**: `teamsMode` = ligado; `syncWhitelist` = ligado (as duas chaves são independentes entre si).

**Feedback de edições falhadas**: `editFeedbackEnabled` = ligado (reescreve com diagnóstico somente leitura as falhas nativas das ferramentas de edição; desligado, os erros nativos passam intactos).

**Roteamento por intenção** (indisponível por padrão; são precisos classificador + pelo menos um candidato + ligar a chave mestra): `intentEnabled` = desligado (desligado, a entrada Auto fica oculta e as sessões que já a tinham escolhido caem na cadeia de fallback); rota do classificador sem definir; tipo de classificador `chat`; lista de candidatos vazia (as categorias pré-instaladas só entram no roteamento com um modelo preenchido); janela de cache `300` s / limiar de confiança da troca `80` / timeout de classificação `60000` ms; histórico de `6` mensagens / `1200` caracteres; `intentContextWindow` = `250000`.

**Trim de contexto**: `trimEnabled` = ligado; `trimMode` = `auto` (avisos + ferramentas de dobra + folds automáticos na fronteira de ociosidade: crescimento / linha de orçamento / pressão / emergência); portão de crescimento `22500` + incremento `55000` tokens; linha de orçamento ligada (alvo de compressão = atual × `0.5`, limitado pelo orçamento do pool); pressão `45%` / emergência `90%`; avisos advisory `50%` / `80%`; cauda protegida `6` mensagens; teto de cadência de folds `30` por hora; modelo secundário não definido (herda o modelo da sessão) — detalhes na seção «Trim automático do contexto» abaixo.

**Observações de fábrica**: ① o roteamento por intenção vir indisponível de fábrica é proposital — três passos para ligar (classificador, candidatos, chave); ② a janela efetiva do Auto já nasce em 250000 — o guard-rail garante 0.8×janela ≥ force (200000), então a linha de compactação do núcleo (200000) cai exatamente sobre a linha de entrega suave (200000); ③ o que mais se sente de fábrica é o trio de níveis: 80k lembra de delegar / 100k aperta a leitura / 200k entrega sozinho (documento + compactação) — sem nenhuma configuração.

## Trim automático do contexto

Sessões longas ficam baratas: os trechos já consumidos da conversa viram resumos determinísticos compactos — de forma totalmente automática e sem quebrar o cache de prompt do provedor. Numa fronteira de ociosidade, o motor de trim (`host/context-trim/`) escolhe os trechos que valem um fold, um modelo secundário escreve o resumo (só sob pressão de emergência rola um fold mecânico sem chamada ao modelo secundário) e o fold é gravado no estado de folds da sessão. A partir daí, toda requisição de saída é reconstruída desse estado — blocos de resumo substituem os trechos dobrados e a cauda viva fica intacta. A sessão armazenada nunca é reescrita, e nada acontece no meio de um stream.

Níveis de automação (`trimMode`):

- **`off`** — só medição: a amostragem de uso e de acertos de cache continua rodando; sem banner, sem folds.
- **`advisory`** — o modelo da sessão dobra sozinho: as ferramentas `ctx_trim_fold` e `ctx_trim_status` mais o cabeçalho de protocolo ficam expostas. Quando a pressão da sessão atinge `trimAdvisoryPercent` da janela efetiva, o motor acrescenta um lembrete de dobra fixado como sufixo `user/message` ao final da surface ativa da sessão (não ao cabeçalho system do despacho) — repetido imediatamente ao escalar para crítico e removido quando a pressão volta abaixo da linha. Na linha crítica o próprio motor executa uma dobra mecânica de alívio (arrefecimento de 90 s, `trimCriticalRelief` = ligado).
- **`auto`** (padrão) — tudo isso mais folds automáticos na fronteira de ociosidade, em quatro degraus: um portão de crescimento (crescimento > `trimGrowthTokens` medido a partir da mínima pós-dobra do último fold — a âncora que mantém o portão armado após dobras confirmadas em pontos altos da view — E um incremento comprimível contíguo ≥ `trimIncrementTokens`), uma linha de orçamento (`trimBudgetEnabled`, ligada por padrão: um teto absoluto de min(orçamento do pool, atual × `compressBudgetRatio`) que fica entre pressão e crescimento e compartilha o piso de incremento do portão, capturando as view que um fold confirmado deixou acima do orçamento), um degrau de pressão (`trimPressurePercent` da janela de contexto) e um degrau de emergência (`trimEmergencyPercent` — um fold mecânico com cooldown próprio).

As chaves principais estão abaixo — o conjunto completo (também `trimAdvisoryRepeatMs`, `trimLadderEnabled` e os limiares da escada, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) fica em Configurações → dsh-switchman; os padrões vêm de `host/config.js`:

| Chave | Padrão | Significado |
| --- | --- | --- |
| `trimEnabled` | `true` | Chave mestra. Desligado desativa folds e métricas por completo (o listener degrada a puro pass-through). |
| `trimMode` | `auto` | `off` só medição / `advisory` folds conduzidos pelo modelo / `auto` folds conduzidos pelo sistema. |
| `trimGrowthTokens` | `22500` | Portão de crescimento: dobra quando a view de saída crescer isso desde o último fold. |
| `trimIncrementTokens` | `55000` | Companheiro do portão: o incremento comprimível contíguo também precisa alcançar esse tamanho. |
| `trimPressurePercent` | `45` | Degrau de pressão: dobra quando o uso da view alcança essa porcentagem da janela de contexto. |
| `trimEmergencyPercent` | `90` | Degrau de emergência: fold mecânico forçado (sem chamada ao modelo secundário) nessa porcentagem. |
| `trimAdvisoryPercent` | `50` | Linha de lembrete advisory: ao atingir essa porcentagem da janela efetiva, o motor insta o modelo a dobrar já com `ctx_trim_fold` (somente modo advisory). |
| `trimAdvisoryCriticalPercent` | `80` | Linha crítica: ao cruzá-la, repete o lembrete de imediato (mudança de faixa), e a faixa crítica repete a cada 45 s em vez do limite de mesma faixa de 120 s `trimAdvisoryRepeatMs`. |
| `trimWindowTokens` | `0` | Limite de janela efetivo para o cálculo dos níveis: calculado sobre min(janela do modelo, limite). `0` = segue `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Alívio crítico advisory: ao atingir a linha crítica, o próprio motor executa uma dobra mecânica (estilo emergência), com cooldown de 90 s. |
| — | — | As porcentagens do trim não são comparáveis ao medidor de contexto do compositor: o trim divide o último prompt pago (máximo de view/wire) pela janela efetiva (limite incluído); o medidor mostra a projeção do próximo prompt sobre a janela completa do modelo. |
| `trimProtectedTail` | `6` | As últimas N mensagens nunca são dobradas. |
| `trimMaxFoldsPerHour` | `30` | Teto de cadência de folds por hora rolante para o modelo secundário (os de emergência ficam fora). |
| `trimSideModel` | não definida | Rota do modelo secundário que escreve os resumos. Vazia = seguir o provider/model da sessão, sem herdar o effort da chamada; a ladder distillation também usa esta rota. O effort do resumo aceita um pin manual independente; se não fixado, os metadados do modelo recomendam o nível de reasoning habilitado mais baixo; se o modelo só tiver interruptor sim/não, escolhe-se off. Se não houver suporte a reasoning ou os metadados não estiverem disponíveis, nenhum effort é enviado e prevalece o comportamento padrão do modelo/adaptador. |
| `trimFoldFallbackModel` | não definida | Rota de nova tentativa quando o modelo secundário de resumos falha; um fold de pressão degrada então para mecânico. Vazia = sem fallback. O modelo de fallback do fold escolhido manualmente tem um pin de effort independente; sem pin, usa a mesma recomendação por metadados do modelo de resumo e, sem metadados, o padrão do modelo. Escolha uma rota com folga em cooldowns, controle de risco e concorrência. |
| `trimStateDir` | não definido | Sobrepõe o diretório do estado de folds. Vazio = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Envia os folds confirmados para a superfície da sessão (par de eventos: medição shadow-price + replace com `surfaceOp`). OFF mantém a view apenas com splices. |

**Caminhos do gatilho.** As verificações de degraus rodam na fronteira de ociosidade e, como fallback para hosts onde os eventos de estado de ociosidade são inalcançáveis, após cada conclusão do fluxo do modelo (limitadas a uma avaliação a cada 60 s por sessão). Cada decisão — folds e no-ops igualmente — é anexada como uma linha `key=value` com timestamp a `decisions.log` no diretório do estado de folds (veja `trimStateDir`), dando aos folds uma trilha de auditoria offline; o vocabulário de linhas (`view-applied`, linhas de decisão/resultado de folds, `surface-replace`, `surface-replace skipped reason=…`) está catalogado em [docs/context-trim.md](./docs/context-trim.md).

**Verdade do fio e estado estacionário.** As linhas de decisão carregam `view=<n>` e, depois que uma resposta chega, `wire=<n>` — o prompt real do provedor (entrada sem cache + leitura de cache + escrita de cache, amostrado do evento de uso do stream). A estimativa da view conta apenas o array de mensagens e sempre lê menos que o fio, pelo overhead fixo (medido ≈ 17.3k: system prompt + esquemas de ferramentas + persona), então os degraus de pressão e de emergência avaliam sobre `max(view, wire)`, e só `wire` é uma leitura do tamanho do prompt. Numa janela de 150k o dente-de-serra medido (sessões reais, padrões) deixa o fio em ≈ 40–44k logo após um fold ↔ 64–97.5k no seguinte (≈27%–65% da janela), um fold a cada ~25k de crescimento bruto, com o teto fixado em 97.5k pelo degrau de pressão em vez da janela. Se `view` sobe sem que nenhuma linha `surface-replace` apareça, leia as linhas de salto (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Épocas de compactação do host.** As referências de fold são ancoradas em ids de mensagens e hashes de conteúdo; quando o próprio host compacta o histórico reenviado, o livro inteiro envelhece de uma vez: nenhum bloco se localiza, a view retrocede silenciosamente ao histórico bruto (fail-open — o registro de decisões anota `view-applied applied=0`) e o plugin reancora sua linha de base de crescimento na view pós-compactação na requisição seguinte. A compactação do host é, assim, a camada de aparo de último recurso; os folds do plugin fazem o trabalho fino dentro de uma época do host. Alguns despachos entregam arrays de solicitação ou objetos de opções totalmente congelados (o laço de agente atual congela em profundidade as requisições montadas); para eles, o `injectView` informa o resultado no registro de decisões: `nothing-to-apply` (nenhum bloco de fold localizado — o histórico bruto É a view), `in-place`/`swapped` (a view dobrada seguiu com a requisição) ou `none` (havia um fold, mas o despacho congelado não podia carregá-lo — o histórico bruto segue pelo fio). **A substituição de superfície é o caminho de envio quando disponível** (`surfaceFold`, ativado por padrão): na fronteira serial `agent/turn-stopping` mais uma varredura de ociosidade, o plugin anexa o evento de medição shadow-price no estilo do host e UM replacement `user/message` carregando `surfaceOp {op:'replace', startSeq, endSeq}` com `sourceEventSeqs` cobrindo cada nó de superfície sombreado — o mesmo mecanismo que a própria compactação do host usa —, de modo que um fold confirmado chega ao fio a partir do nível de origem, despachos congelados incluídos. Enquanto os despachos recentes de uma sessão registram `none`, o plugin trata a view como somente medição: o nível de água mede em vez disso a contagem relatada pelo provedor (o degrau force e a entrega automática continuam funcionando), os ciclos de fold pausam em vez de queimar chamadas ao resumidor, e o banner de aparo marca a linha com `wire=raw` (folds not shipping; watermark reads the tally); hosts sem o mecanismo de superfície (ou com a flag desligada) mantêm exatamente esse comportamento antigo.

**Como os folds preservam acertos de cache.** Cada fold repaga o prefixo uma vez; a meta é custo amortizado, não taxa de acerto perfeita. O motor faz valer o contrato de cache: folds são somente-acréscimo — a frontier só avança e a zona congelada nunca é editada de novo; a view é reconstruída de forma determinística a partir de (histórico, estado de folds), então o prefixo serializado fica idêntico byte a byte entre folds e o cache do provedor continua acertando; as fronteiras de fold jamais separam uma tool-call do assistant do seu resultado; as últimas `trimProtectedTail` mensagens ficam isentas; e tudo falha aberto — um erro interno degrada a pass-through, nunca a uma requisição quebrada.

**Arbitragem da compactação (removida em 1.11.16).** A arbitragem em nível de preset com `auto: false` silenciava a compactação automática do DSH para que o trim permanecesse o único trimmer semântico. Desde 1.11.16 o bundle não modifica nenhum preset, então a compactação automática do DSH (linha de pressão entre passos, retry por overflow, compactação ao trocar de modelo) volta como rede de segurança de fábrica atrás da escada de dobra do trim, mais precoce e determinística; a camada de trim já defende as epoch de compactação do host (re-ancora sua base após uma compactação e pausa a dobra sob um cadeado de compactação aberto). O `/compact` manual continua funcionando, e a entrega do degrau force (que empresta justamente esse caminho manual) fica intacta.

**Herança de fork.** Uma sessão forkada (fork de subagente) herda o estado de folds do pai por cópia-no-fork — mas só quando o estado do pai existe e o histórico do filho realmente resolve a frontier do pai; senão o filho começa limpo. Uma herança por filho, idempotente entre reinícios.

**O banner de níveis lê a view.** O banner de níveis informa a contagem de tokens da view de saída (o que o modelo de fato vê depois da dobra) em vez da soma armazenada — uma sessão muito dobrada não crava mais o nível no degrau hard.

## Como funciona

- A metade Host (`index.js` + `host/`) injeta as seções byte-estáveis do system prompt (idiomas / faixas / protocolo do nível de água / equipe) mais a linha de nível de água ao vivo pelo snapshot de runtime-context do final (um canal que acrescenta em vez de reescrever o cabeçalho do prompt, então o cache de prompt do provedor fica intacto), além da dupla trava de orçamento de leitura + enforce e os quatro comandos slash (o trio ctx mais `/vision`). Toda configuração salva já vale na montagem do prompt seguinte, sem reinício.
- A metade Client (`client.js`) renderiza a página de configurações, o badge ⚡ e o identificador ◇ do modelo no cabeçalho da sessão e o aviso dinâmico durante o handover; os snapshots de configuração são lidos e gravados pela família de rotas Host.
- A entrada “Switchman” (o nome se localiza conforme o idioma da interface) na barra lateral da página inicial abre com um clique esta mesma página de configuração como painel central; a entrada nas configurações permanece.
- O `cordis.patch.yml` é apenas de inserção desde 1.11.16: o bundle não modifica nenhum preset de fábrica — a doutrina self-first é injetada em tempo de execução como uma seção estática do system prompt (`switchman:doctrine`, ordem 10200, o slot que o persona suffix ocupava), alcançando todas as sessões, presets personalizados incluídos, e um upgrade do DSH nunca mais pode quebrar a criação de sessões. As ferramentas Agent Teams em si vêm do bundle de fábrica e são habilitadas automaticamente ao ligar o modo equipe.

## Manutenção

- Desde 1.11.16 não há nada a ressincronizar depois de um upgrade do DSH: o bundle não carrega overrides de preset, então mudanças nos presets de fábrica não podem quebrá-lo (a manutenção anterior a 1.11.16 — ressincronizar as listas replicadas após cada mudança de preset — se aposenta com elas).
- As linhas de protocolo (todas as tags `[SWITCHMAN:*]`: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) ficam deliberadamente em inglês e estáveis a byte — não as localize.
- `npm pack --dry-run` deve continuar na forma auditada de 72 arquivos / ~550 kB (~1,7 MB descompactado; `docs/` fica de fora).

## Downloads

Todos os downloads do npm desde a primeira publicação, acumulados — desenhados a partir da [API oficial de downloads do npm](https://api.npmjs.org/) e atualizados diariamente pelo GitHub Actions ([script do gráfico](scripts/downloads-chart.mjs)):

![Downloads acumulados do npm para dsh-switchman](docs/assets/downloads.svg)

## License

MIT
