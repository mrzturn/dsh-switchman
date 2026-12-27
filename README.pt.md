# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | **Português** | [Русский](./README.ru.md)

## Instruções da sessão

Em Configurações → dsh-switchman → **Instruções**, use os editores Markdown para definir texto antes e depois do prompt de sistema. Cada nova sessão fixa esses valores; alterações posteriores não afetam sessões existentes. Em predefinições comuns, os dois textos ficam na camada de sistema; o texto posterior fica no fim na montagem inicial e na reconstrução, mas outras seções de sistema podem ser acrescentadas depois. Predefinições com prompt completo usam o campo separado antes da primeira mensagem do usuário e também colocam a doutrina padrão do switchman na camada de usuário, com prioridade inferior à do sistema. A dobra do Switchman protege essa mensagem, mas a compactação nativa do DSH pode alterá-la ou removê-la. As instruções consomem contexto; um armazenamento de snapshots indisponível ou corrompido pode impedir o início ou a continuidade de uma sessão.

> **A família switchman**, mesmo autor, mesma orquestração: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (o original para OpenCode) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (o port para ZCode) · **dsh-switchman** (este repositório, a edição DeepSeek Harness).

![dsh-switchman — o nível de água do contexto comanda o switchman, que desvia a rota](docs/assets/hero.svg)

> Contexto no medidor: cada tarefa encontra sozinha a faixa certa.

## Por que você precisa disso

Se você trabalha com o DSH, com o tempo esbarra em duas coisas: a sessão fica cada vez mais pesada — o histórico empurra o contexto para centenas de milhares de tokens, o modelo começa a esquecer, fica lento e caro, e o /compact manual compacta perdendo detalhes no processo; e quando um agente delega, faz isso pelos motivos errados — a tarefa é pesada, ou o paralelismo está ali à disposição —, e um subagente recém-criado re-deriva tudo o que a sessão já sabia, o que custa mais do que economiza.

dsh-switchman é um plugin para o [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Depois de instalado, o modelo principal continua trabalhando por conta própria — só que com mais critério: escolhe as brigas dele, manda os serviços pequenos para faixas baratas e deixa o roteamento por intenção aterrissar o urgente ou o difícil no modelo certo, reservando para si só o que realmente merece um toque pessoal; descarta o inchado e destila o essencial — as partes já digeridas da conversa se dobram em resumos compactos enquanto o nível de água mede cada gasto, e o contexto viaja sempre leve; e quando delegar é realmente justificado — higiene de contexto, uma segunda perspectiva ou o seu pedido explícito —, pode trazer colegas permanentes a bordo para dividir o trabalho num quadro compartilhado enquanto ele se reserva ao despacho e à aceitação; nunca forma uma equipe só porque há muito a fazer. Não é um modelo novo: é um regulamento de despacho plugado ao DSH mais uma interface de configuração. Em concreto, ele faz dez coisas:

**1. Trim automático do contexto: a sessão fica mais longa, o custo fica plano.** Um `/compact` manual faz você esperar, perde detalhes e atravessa a cache de prompt do fornecedor. O motor de trim automatiza tudo isso: as partes já digeridas da conversa são dobradas em resumos deterministas e compactos nas fronteiras de inatividade (quem escreve é um side model; sob pressão de emergência a dobra é mecânica, sem chamada de modelo), e a partir daí cada requisição de saída é reconstruída a partir do estado das dobras — blocos de resumo substituem as partes dobradas, a cauda viva fica palavra por palavra. O log de sessão salvo nunca é reescrito, e nada toca o stream em pleno curso. As dobras são só append e a reconstrução é determinística: o prefixo serializado fica idêntico byte a byte entre dobras e a cache do fornecedor continua acertando; qualquer falha interna cai em fail-open para o repasse transparente — nunca uma requisição quebrada. Quatro níveis totalmente automáticos (crescimento / linha de orçamento / pressão / emergência), mais um modo advisory em que o próprio modelo dobra — a mecânica está no fim, na seção “Trim automático do contexto”.

**2. Nível de água do contexto: sessões longas não estouram.** A cada turno ele conta os tokens da sessão em tempo real, e três limiares apertam em degraus: 80k (soft, ajustável) pede leituras mais estreitas — só a ingestão volumosa de baixo valor pode ser despachada, nunca porque a pressão está alta; 130k (hard) aperta o orçamento de leitura por chamada e empurra para encerrar; 200k (force) dispara o handover automático — escrita do documento de handover (o log de sessão append-only é a cópia completa), contexto compactado, sessão despertada para continuar: a tarefa não cai no meio. Nem os subagents em segundo plano que ainda estiverem rodando no momento da entrega se perdem: id, descrição da tarefa e caminho do relatório vão para o documento de handover, e a sessão retomada sabe onde coletar os relatórios em vez de despachar o mesmo trabalho de novo; cada subagent enviado carrega ainda um teto próprio e independente e, ao atingi-lo, sai depois de escrever o resumo HANDOFF. O nível lê a visão depois do trim — o que o modelo realmente vê —, então uma sessão muito dobrada não fica mais presa nos limiares altos. Sem um motor de dobragem (trim desligado ou só medição), a escada não é aplicada como está, e sim derivada dos mesmos três valores — force e hard mantêm cada um 90% do seu valor (hard nunca acima do force derivado), soft é o que chegar primeiro entre o valor soft e início da sessão + 20k (`wmNoFoldTiers` = `derive`; `inherit` usa os valores como digitados) — e as linhas soft e hard liberam uma permissão estreita de despacho: uma subtarefa autocontida que precise de vários passos de ferramentas, ou uma leitura cuja saída bruta seja grande, pode agora ser despachada, enquanto leitura do caminho crítico, decisões e verificação continuam na própria mão. Com dobragem ligada, essas linhas não carregam texto de despacho além dessa cláusula estreita. Se o automático não estiver do seu jeito: `/ctx-pause` interrompe todas as ações (a medição continua), `/ctx-resume` retoma a qualquer momento — e depois de reiniciar volta sozinho; `/ctx-handover` dispara sob demanda o mesmo handover, sem esperar o teto. Um subagent que volta no seu limiar entrega a tarefa — isso nunca é o fim do trabalho: o contexto do pai carrega uma linha de runtime que nomeia o subagent, o que ele estabeleceu e o que resta, com a tag exata para o próximo despacho, e a doutrina transforma a continuação em dever. A continuação é por padrão um subagent novo (o mesmo filho apenas enquanto a dobragem estiver ligada e o contexto dele estiver em ou abaixo da linha soft dele); três continuações seguidas sem que o restante encolha interrompem a linha e perguntam ao usuário. Com dobragem ligada, as linhas soft e hard do subagent ficam em silêncio — o motor de dobragem cuida do contexto — e cada resultado de leitura tem um teto próprio (`wmFoldReadCapTokens`, 8000 tokens): um `read` / `glob` / `grep` grande demais é cortado no teto com um aviso que indica o próximo `offset` / `limit`; a leitura continua no mesmo turno e nada é recusado, `bash` conta mas nunca é cortado.

**3. Roteamento por intenção: chega a mensagem, o modelo toma seu posto.** Ao escolher “Auto (roteamento por intenção)” para a sessão, cada mensagem do usuário passa primeiro por um pequeno modelo classificador, que a faz aterrissar no candidato mais adequado — cada candidato traz uma nota de capacidades de uma linha para orientar a escolha. A decisão vale para o turno: se a confiança não chega ou a janela de cache ainda está aberta, o modelo atual permanece (a cache de prompt dele segue rendendo); só se troca quando a confiança sobra ou o modelo atual não está entre os candidatos. A troca acontece em silêncio na camada de chamada — nenhum barulho de “modelo trocado” na sessão — enquanto um chip acima da caixa de entrada mostra rota e confiança em tempo real. Como classificador servem tanto pequenos modelos de decisão quanto modelos de chat genéricos; candidatos, limiares e janela de cache ficam sempre a uma página de configurações de distância.

**4. Modo Agent Teams: do trabalho solo para comandar uma equipe.** Ligado por padrão: a doutrina de equipe vem ativa desde a instalação; para voltar ao despacho leve via subagent, basta desligar. Na página de configurações, duas chaves independentes: **Modo Agent Teams** — ao ligar, injeta a doutrina de equipe (orquestração self-first: o trabalho fica por padrão nesta sessão e só é delegado por higiene de contexto ou para uma segunda perspectiva + verificação em níveis + disciplina do quadro de tarefas compartilhado) e habilita automaticamente os Agent Teams do DSH: o modelo principal pode recrutar colegas permanentes (`spawn_teammate`), despachar trabalho para o quadro compartilhado (`team_task_*`) e trocar mensagens com eles. Há uma disciplina clara sobre quando formar a equipe: cada turno é avaliado contra três etiquetas estruturais de restrição — subtarefas paralelizáveis, fronteiras de permissão, lacunas de capacidade — e com pelo menos duas a precondição estrutural para uma equipe permanente fica satisfeita — decidir se delega continua sendo papel da regra self-first, e delegando, a equipe é o canal preferido; caso contrário, o despacho via subagent continua sendo o caminho padrão quando uma delegação se justifica e equipes só se formam por pedido explícito; o peso da tarefa, o volume de leitura e a pressão de contexto nunca são motivos para delegar. Desligando a chave de novo, as cláusulas de equipe somem sem resíduo, e as ferramentas de equipe nas sessões em andamento não são recolhidas. **Sincronização da whitelist de modelos de subagent** — o DSH tem uma whitelist de autorização “Permitir que os agents escolham modelos para os subagents”: rotas escolhidas nos pools mas não autorizadas são recusadas quando o modelo principal as nomeia explicitamente (no modo equipe, são marcadas com ⚠). Com esta chave ligada, a união dos seis pools é gravada de uma vez nessa whitelist — sem configurar dos dois lados: o switchman é a única fonte da verdade. A whitelist vale como snapshot por “nova sessão”: a sincronização só alcança as sessões abertas depois.

**5. Seis pools de despacho: a cada trabalho, o seu modelo.** A faixa é escolhida primeiro pela categoria da tarefa — o que uma faixa contém nunca decide qual faixa escolher: economy (saída volumosa tolerante a erros, onde o barato basta), mechanical (trabalho regido por regras com um patamar de correção — codemods, migrações, scaffolding, geração de testes, consultas scriptadas), main (subtarefas autocontidas que exigem julgamento), hard (uma segunda opinião sobre uma decisão que você já tem, de outro modelo — nunca “é pesado, passe adiante”), vision (só quando o modelo da sessão não consegue ler a entrada), review (crítica de um artefato: revisão independente ou revisão adversária). As categorias se aplicam só a um despacho que a regra self-first já justifica, então não acrescentam motivo para delegar. Na página de configurações você marca os candidatos, ordena as prioridades (com níveis opcionais S/A/B/C) e fixa um reasoning effort por rota — o dropdown lista os níveis que aquele modelo realmente suporta, não três níveis genéricos. A cada turno, o prompt do modelo principal carrega o bloco `[SWITCHMAN:POOLS]` — as categorias de faixas mais a sua tabela ordenada —, e o modelo principal escolhe primeiro a faixa e depois pega as entradas dessa faixa na ordem em que estão listadas. O modo de execução tem três estados: off / advice / enforce (enforce = modelos fora do pool são recusados na hora).

**6. Preferências de idioma: pergunta uma vez, lembra para sempre.** Um dropdown para cada um dos três idiomas — respostas, comentários de código, documentos — com escopo à escolha: global ou por projeto (`.switchman/lang.json`). Pode deixar em branco: no primeiro uso perguntam uma vez, no idioma da interface do DSH, e daí em diante toda sessão segue sozinha.

**7. Idioma da interface: o plugin também fala o seu idioma.** No topo da página de configurações entra uma nova seção “Interface” com um dropdown “Idioma da interface” (chave de configuração `uiLocale`): Automático (segue o idioma do app DeepSeek Harness; chinês simplificado por padrão) ou qualquer um dos idiomas da interface do plugin, sempre pelo endônimo, nunca traduzido. Ele troca só a interface do próprio plugin — o badge do cabeçalho, o painel da página inicial e a página de configurações —, não o idioma do app DSH: a prévia é imediata, sem reinício; ao salvar, a escolha fica guardada; o próximo início a restaura; qualquer falha volta ao idioma do app; e todos os dicionários vêm dentro do bundle, sem download.

**8. Verificação em níveis: mudou, testa.** Cada alteração é verificada na sessão que a escreveu; uma que toque lógica central / segurança / consistência de dados, ou alcance código que essa sessão não leu, vai para um tester validar, e uma acima de 300 linhas ou que toque essa lógica recebe também um reviewer com revisão independente. O modelo do reviewer é escolhido ancorando no modelo do “agent que escreveu o diff”, evitando-o sempre que possível; se no pool não dá para evitá-lo, a conclusão declara DOWNGRADED. Basta dizer “não use equipes” e ele volta na hora a trabalhar sozinho.

**9. `/vision`: até modelo somente texto lida com imagens.** Quando o modelo principal não sabe ler imagens, o DSH recusa na entrada as mensagens que as trazem. Você anexa a imagem e digita `/vision onde está o erro nesta imagem`: a imagem é entregue à leitura de um modelo do pool multimodal, e a conclusão volta para a sessão atual. Acima da caixa de entrada aparece antes o aviso “o modelo atual não suporta leitura de imagens”; se um envio direto da imagem for recusado, a mensagem é reescrita uma vez para `/vision` e reenviada sozinha, sem precisar refazer à mão; sem pool multimodal configurado, o comando recusa e indica como configurar.

**10. Feedback corretivo de edições falhadas: a edição que falha se explica sozinha.** Quando uma substituição literal (`edit` / `str_replace_editor`) falha com “old_str não encontrado” ou “corresponde várias vezes”, o plugin diagnostica o arquivo no ato (somente leitura, nunca escreve), intercepta o erro nativo e o substitui por feedback autocorretivo: se o old_str realmente sumiu (o arquivo mudou desde a leitura) ou se foi enganado por espaço final / deriva de indentação (com a âncora exata para corrigir); em correspondências múltiplas, cada ocorrência é citada com número de linha e trechos delimitados; a ferramenta `edit` recebe ainda a dica de `replace_all`; e após a terceira falha do mesmo tipo no mesmo arquivo entra a linha “mude de estratégia”. Ligado por padrão (`editFeedbackEnabled`); o diagnóstico é de melhor esforço — qualquer falha interna deixa passar o erro nativo intacto.

Só um modelo? Ainda vale a pena instalar — trim automático, controle do nível de água e verificação em níveis não ligam para quantos modelos você tem, e sessões longas de modelo único se beneficiam do mesmo jeito. O roteamento por intenção só faz sentido com vários candidatos de modelo: deixe desligado até ampliar o elenco.

## Skills embutidas

- **db-query** — verificação somente leitura em MySQL/Redis: rode SQL para checar registros, chaves de cache / TTLs, consistência entre stores. Recusa qualquer escrita. Inicialização no primeiro uso (veja abaixo).
- **git-commit-message** — texto de commit dentro das convenções. Só texto; nunca toca no git.
- **requirement-docs** — uma especificação única para requisitos / PRD / documentos de design, arquivada em `docs/requirements-and-design/`.
- **sharp-review** — revisão adversativa de uma ideia, plano, design ou decisão: enquadramento das premissas, fraquezas reais (no máximo 5, nunca infladas) com evidência e a correção mais barata, caminhos alternativos, pré-mortem e veredito «seguir / corrigir uma coisa e seguir / parar». Carregada só quando você pede; não para diffs de código.
- **advisory-modes** — cinco modelos de pensamento sob demanda com estrutura de saída fixa: esclarecer primeiro, planejar de trás para frente a partir do objetivo, olhar de especialista, tabela de decisão, extrair o material. Carregado só quando você nomeia um; nunca é o comportamento padrão.

## Início rápido

**Requisito**: DSH 0.4.0-rc.1 ou mais recente (`engines.dsh` = `>=0.4.0-rc.1`; as versões prévias contam). Em um runtime mais antigo, o gerenciador de plugins relata o intervalo como um requisito não atendido e bloqueia a instalação e a ativação — nenhuma versão posterior a 1.18.0 se instala ali.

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

   Cada aba está recolhida; abra a que você estiver configurando para ver a captura e as notas.

   <details>
   <summary>Geral</summary>

   ![Página de configuração do dsh-switchman, aba «Geral»](docs/assets/tabs/general-pt.png)

   - **Interface** — o idioma da interface do próprio plugin. Na captura está selecionado “Português”: é a prévia imediata, a página inteira troca na hora; por padrão fica o chinês simplificado (`uiLocale` = `zh`); “Automático” segue o idioma do app DSH. A escolha fica guardada ao salvar, e dá para voltar a “Automático” a qualquer momento.
   - **Idioma** — o idioma do que o agente produz. O escopo na captura é “Global (este perfil)” (dá para ser por projeto também, cada um lê o próprio `.switchman/lang.json`); os três dropdowns de respostas / comentários de código / documentos estão todos fixados em “Português (pt)”, cada um com uma linha de status “Atual: …” embaixo. Pode deixar tudo em branco: no primeiro uso perguntam uma vez e fica guardado.

   </details>

   <details>
   <summary>Instruções</summary>

   ![Página de configuração do dsh-switchman, aba «Instruções»](docs/assets/tabs/instructions-pt.png)

   - **Instruções** — três campos Markdown: o texto que vai antes do prompt de sistema, depois dele e antes da primeira mensagem do usuário (o campo de camada de usuário que os presets de prompt completo usam). Sessões novas congelam o texto atual; a dobragem do Switchman o protege, mas a compactação nativa do DSH ainda pode reescrevê-lo.

   </details>

   <details>
   <summary>Despacho</summary>

   ![Página de configuração do dsh-switchman, aba «Despacho»](docs/assets/tabs/dispatch-pt.png)

   - **Pools de despacho** — seis cards em uma só coluna: leve / mecânico / principal / difícil / multimodal / revisão. Em cada card você marca os candidatos agrupados por provider; marque “ordem manual” e ele vira uma lista de prioridade numerada, reordenável com ↑ ↓ ✕; ao lado de cada rota dá para fixar o reasoning effort (padrão “seguir a faixa”). A linha de resumo no topo se atualiza em tempo real; na captura: “4/6 pools definidos · 14 no ranking · modo Advice”.
   - **Ranking de capacidade + modo de execução** — a união dos modelos escolhidos nos seis pools, ordenada por capacidade com os mais fortes na frente (na captura glm-5.3 ancorado em S e glm-5.3-flash ancorado em A); dá para reordenar e cortar; o modo de execução vai de advice / enforce (enforce = modelos fora do pool são recusados na hora).

   </details>

   <details>
   <summary>Intenção</summary>

   ![Página de configuração do dsh-switchman, aba «Intenção»](docs/assets/tabs/intent-pt.png)

   - **Roteamento por intenção** — a chave mestra, a rota do modelo pequeno do classificador, o tipo de classificador (chat / systemone), a lista de candidatos independente (cada um com sua nota de capacidade), janela de cache / limiar de confiança / timeout / orçamento de histórico e um modelo de fallback opcional. Ligado, o seletor de modelos ganha a entrada localizada “Automático (roteamento por intenção)” e acima da caixa de entrada aparece o chip com o modelo roteado e a confiança.

   </details>

   <details>
   <summary>Restrições</summary>

   ![Página de configuração do dsh-switchman, aba «Restrições»](docs/assets/tabs/constraints-pt.png)

   - **Restrições** — a camada consultiva P0: a linha de tag `[SWITCHMAN:CONSTRAINTS]` com a tabela de skills anotadas, o diretório do registro de skills (padrão `<cwd>/.dsh-switchman/skills/`), os blocos `[SWITCHMAN:POOLS-FEEDBACK]` e `[SWITCHMAN:POOLS-DIFF]`, a observabilidade dos resultados de despacho e o feedback corretivo quando uma edição falha. Apenas consultivo: o comportamento de despacho não muda.

   </details>

   <details>
   <summary>Nível</summary>

   ![Página de configuração do dsh-switchman, aba «Nível»](docs/assets/tabs/watermark-pt.png)

   - **Nível de água do contexto** — os três limiares (na captura 80000 / 130000 / 200000), o orçamento de leitura por chamada (3500), o comportamento do limiar hard (deixa passar com limitação / bloqueia), a chave do handover automático, o teto independente dos subagents e o seletor “Níveis sem dobragem” (`wmNoFoldTiers`: derivar dos valores acima — o padrão — ou usá-los sem alteração) ficam todos nesta área. Uma linha de comandos embaixo: `/ctx-pause` pausa as intervenções · `/ctx-resume` retoma · `/ctx-handover` escreve o documento e entrega na hora (ele conduz a sessão até o limite de inatividade antes de compactar: o resultado pode levar alguns minutos). Com dobragem ligada, o **teto de leitura em modo dobragem** (`wmFoldReadCapTokens`, 8000) limita o que um único resultado de `read` / `glob` / `grep` pode devolver — um resultado grande demais é cortado com um aviso, as leituras seguintes do turno seguem normalmente (`bash` é contado mas nunca cortado).

   </details>

   <details>
   <summary>Corte</summary>

   ![Página de configuração do dsh-switchman, aba «Corte»](docs/assets/tabs/trim-pt.png)

   - **Corte do contexto** — o modo de corte e a chave de corte automático, a dobra em degraus (T1 / T2 / T3), a compressão por orçamento, a intenção de tarefa protegida, os limiares de crescimento / incremento / pressão / emergência, os modelos de resumo e de reserva para a dobra, e o log de depuração.

   </details>

   <details>
   <summary>Agent Teams</summary>

   ![Página de configuração do dsh-switchman, aba «Agent Teams»](docs/assets/tabs/teams-pt.png)

   - **Equipe de agentes** — as duas chaves, modo equipe e sincronização da whitelist, começam ligadas; na captura estão ligadas, e abaixo de cada uma há uma linha de status de sincronização.

   </details>

   <details>
   <summary>MCP</summary>

   ![Página de configuração do dsh-switchman, aba «MCP»](docs/assets/tabs/mcp-pt.png)

   - **MCP** — o gerenciador de MCP do DSH: cada servidor disponível neste perfil, com ações para testar, reiniciar, editar e remover, além de um formulário para adicionar um. As mudanças nesta aba são salvas e surtem efeito na hora.

   </details>

   <details>
   <summary>Skills</summary>

   ![Página de configuração do dsh-switchman, aba «Skills»](docs/assets/tabs/skills-pt.png)

   - **Skills** — as skills que o DSH lê dos diretórios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`); as integradas (`advisory-modes`, `sharp-review`) ficam marcadas. Ative, edite, exclua ou crie uma skill ali mesmo.

   </details>
    <details>
    <summary>Memória</summary>

    ![A página de configurações do dsh-switchman, aba Memória](docs/assets/tabs/memory-pt.png)

    - **Memória** — os três interruptores no topo (ativar, gravação do agente, limite do índice) salvam com a página; o gerenciador de memória abaixo lista as memórias de um projeto em três vistas (arquivadas, para arquivar, lixeira) com fixar / editar / esquecer, seleção e processamento em lote, um formulário de criação que **Nova memória** abre ao lado das vistas e que se recolhe depois de salvar (uma memória criada ali é arquivada na hora), e salva por conta própria. O seletor de projeto mostra em cada nível a quantidade de memórias **a arquivar** e avisa ao lado, de forma destacada, quando há memórias pendentes; o seletor de **idioma da memória** ao lado define o idioma em que as novas entradas são escritas (padrão global, cada projeto pode substituí-lo); enquanto a página tiver alterações não salvas, a entrada **Switchman** da barra lateral mostra um ponto vermelho.

     </details>

     <details>
     <summary>Pastas do projeto</summary>

     ![A página de configurações do dsh-switchman, aba Pastas do projeto](docs/assets/tabs/projects-pt.png)

     - **Pastas do projeto** — o interruptor no topo é salvo com a página; o gerenciador abaixo lista, para cada workspace, o diretório principal, as pastas associadas e o nível de acesso de cada uma (Somente leitura / Editável). É possível adicionar pastas por workspace com «Adicionar pasta» (seletor de diretório nativo) e gerenciá-las pelo menu de nível e «Remover»; as alterações são salvas na hora.

     </details>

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

**Nível de água do contexto**: soft `80000` / hard `130000` / force `200000` tokens; orçamento de leitura por chamada `3500`; comportamento ao estourar o orçamento `cap` (corta e avisa); `wmAutoHandover` = ligado (no force, escrita do documento de handover + compactação automáticas); o teto dos subagents = ligado (200k compartilhadas); sem um motor de dobragem as três linhas são derivadas desses valores — force × 0.9, hard = 90% de hard (nunca acima do force derivado), soft = min(soft, início da sessão + 20k) — só avançam, nunca atrasam (`wmNoFoldTiers` = `derive`; `inherit` usa os valores como digitados). Com dobragem ligada, as linhas soft/hard do subagent ficam em silêncio e o teto de leitura por resultado `wmFoldReadCapTokens` = `8000` tokens vale para `read` / `glob` / `grep` (um resultado grande demais é cortado no teto com um aviso que indica o próximo `offset` / `limit`; mais adiante no turno nada é recusado; `bash` contado, nunca cortado). Continuação do handover: um HANDOFF `partial` de um subagent abre um lembrete de runtime no pai até que um subagent de continuação comece de verdade (um despacho que o DSH recusa o deixa lá) ou um turno do usuário comece; três continuações seguidas sem que se veja o restante encolher — uma lista não detalhada nunca mostra isso → STOP e perguntar ao usuário, e um turno do usuário reinicia essa contagem.

**Agent Teams**: `teamsMode` = ligado; `syncWhitelist` = ligado (as duas chaves são independentes entre si).

**Feedback de edições falhadas**: `editFeedbackEnabled` = ligado (reescreve com diagnóstico somente leitura as falhas nativas das ferramentas de edição; desligado, os erros nativos passam intactos).

**Roteamento por intenção** (indisponível por padrão; são precisos classificador + pelo menos um candidato + ligar a chave mestra): `intentEnabled` = desligado (desligado, a entrada Auto fica oculta e as sessões que já a tinham escolhido caem na cadeia de fallback); rota do classificador sem definir; tipo de classificador `chat`; lista de candidatos vazia (as categorias pré-instaladas só entram no roteamento com um modelo preenchido); janela de cache `300` s / limiar de confiança da troca `80` / timeout de classificação `60000` ms; histórico de `6` mensagens / `1200` caracteres; `intentFallbackRoute` opcional sem definir, com o próprio effort no padrão do modelo se for configurada mais adiante; `intentContextWindow` = `250000`.

**Trim de contexto**: `trimEnabled` = ligado; `trimMode` = `auto` (avisos + ferramentas de dobra + folds automáticos na fronteira de ociosidade: crescimento / linha de orçamento / pressão / emergência); portão de crescimento `22500` + incremento `55000` tokens; linha de orçamento ligada (alvo de compressão = atual × `0.5`, limitado pelo orçamento do pool); pressão `45%` / emergência `90%`; avisos advisory `50%` / `80%`; cauda protegida `6` mensagens; teto de cadência de folds `30` por hora; modelo secundário não definido (segue o provedor/modelo da sessão, não o effort da chamada de sessão); sem um pin de effort explícito, usa-se o nível de raciocínio mais baixo habilitado nos metadados do modelo, escolhe-se `off` para modelos só de alternância, e omite-se o effort quando o raciocínio não é suportado ou os metadados não estão disponíveis (padrão do modelo). A destilação em escada compartilha essa rota e essa política; uma rota fold-fallback configurada tem um pin de effort independente com o mesmo padrão ciente do modelo. **Dobra em escada ligada** — T2 destila os resumos T1 acumulados (massa de 8000 tokens, ≥3 blocos), T3 destila T2 (massa de 6000 tokens, ≥2 blocos); o motor nunca mostra ao modelo um nível de água, uma porcentagem ou um número de progresso — detalhes na seção «Trim automático do contexto» abaixo e em [docs/ladder-fold.md](./docs/ladder-fold.md).

**Observações de fábrica**: ① o roteamento por intenção vir indisponível de fábrica é proposital — três passos para ligar (classificador, candidatos, chave); ② a janela efetiva do Auto já nasce em 250000 — o guard-rail garante 0.8×janela ≥ force (200000), então a linha de compactação do núcleo (200000) cai exatamente sobre a linha de entrega suave (200000); ③ o que mais se sente de fábrica é o trio de níveis: 80k estreita as leituras / 130k aperta a leitura / 200k entrega sozinho (documento + compactação) — sem nenhuma configuração.

## Memória

Configurações → dsh-switchman → aba **Memória** (ativada por padrão: `memoryEnabled`) dá ao modelo uma memória duradoura baseada em arquivos. As memórias são arquivos Markdown com frontmatter YAML sob `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` para o que vale em todo lugar e `projects/<key>/` por projeto, sendo a chave o nome do diretório do repositório mais um hash curto do seu diretório common do Git (worktrees vinculados compartilham um projeto; fora de um repositório usa-se o diretório da sessão). Cada uma tem nome, tipo (`user`, `feedback`, `project`, `reference`, `other`), uma descrição de uma linha e um conteúdo de até 4 KB. Enquanto o recurso está ativado, cada passo leva um índice curto das memórias do projeto atual e globais — nome, descrição, tipo, origem e data, no máximo `memoryInjectMax` linhas (padrão `12`, `0` = nenhuma) — e o modelo lê ou grava sob demanda com `sw_memory_get`, `sw_memory_list`, `sw_memory_save` e `sw_memory_forget`: no máximo cinco gravações por sessão, e conteúdo com aparência de segredo é recusado em todo caminho de escrita. Com `memoryAgentWrite` desativado, a memória é somente leitura para o agente e só esta aba edita.

O **gerenciador de memória** da aba lista as memórias de um projeto em três vistas — **Arquivadas** (o que o modelo vê), **Para arquivar** (guardado, mas não injetado: o que o modelo escreve chega aqui e só entra no índice quando é arquivado nesta aba, ou quando uma sessão *posterior* salva a mesma entrada de novo; salvar de novo na mesma sessão não conta) e a **lixeira** — com uma caixa de seleção por linha: clique num nome para ler o conteúdo, **Fixar** / **Editar** / **Esquecer** na linha — esquecer exige um segundo clique e move a entrada para a **lixeira**, onde é restaurada ou excluída definitivamente — e crie outras novas com **Nova memória** ao lado das vistas: o formulário abre quando pedido, recolhe depois de salvar e uma memória criada ali é arquivada na hora (sem fixar). Marque várias linhas e a barra de lote as trata de uma vez — arquivar, desarquivar, fixar, esquecer, restaurar ou excluir definitivamente; esquecer e excluir em lote pedem um segundo clique, e cada pedido leva o carimbo de conflito da própria linha. **Editar** também abre o histórico conservado (as últimas cinco versões); um salvamento que disputou com outro escritor é recusado como conflito em vez de sobrescrever. Cada alteração salva por si só e nunca suja o salvamento da página. Novas rotas sob `/api/dsh-switchman/memory`: `projects`, `trash` e `history` (`GET`), a coleção e `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` e `purge` (`POST`). `language` (`GET` / `PUT`) lê e define o idioma de um nível. As quantidades do seletor vêm de `projects`: cada linha traz `inbox` (entradas ainda não arquivadas), `memoryLanguage` (a configuração do nível: `""` não configurado, `auto` = o modelo decide, ou um código da lista permitida) e `effectiveLanguage` (o que vale para o nível: a própria configuração, senão a global; `""` = o modelo decide). A configuração é uma preferência e não um conteúdo — sem carimbo, vence a última gravação — e é injetada como uma linha no contexto final, para que o cabeçalho estático permaneça estável byte a byte.

## Pastas do projeto

Configurações → dsh-switchman → aba **Pastas do projeto** (ativada por padrão: `projectFoldersEnabled`) informa ao modelo quais diretórios um workspace realmente abrange. Um workspace do DSH tem um diretório principal, mas um projeto costuma envolver vários repositórios — o frontend aqui, a API ali, um pacote compartilhado em outro lugar. Associe essas pastas ao workspace e defina um nível de acesso para cada uma:

- **Somente leitura** — o modelo vê e pode ler a pasta em todas as sessões; `edit`, `write`, `str_replace_editor`, `apply_patch` e `ssh_download` são recusados dentro dela, e os comandos não podem usá-la como diretório de trabalho.
- **Editável** — além de somente leitura, permite gravar: a pasta é registrada como raiz gravável do sandbox da sessão (registrada novamente após retomar ou bifurcar) e os comandos podem ser executados a partir dela (`workdir` da ferramenta shell e diretório de trabalho de um novo terminal).

A partir daí, cada sessão inclui uma linha curta `[SWITCHMAN:PROJECT-FOLDERS]` com o diretório principal e o nível de cada pasta; os subagentes também a herdam. O interruptor é salvo com a página; a lista abaixo é salva separadamente — **Adicionar pasta** abre o seletor de diretório nativo (uma pasta igual ou que contenha o diretório principal é recusada), e o menu de nível e **Remover** gravam imediatamente. Se outra aba fizer uma alteração ao mesmo tempo, a lista é recarregada em vez de sobrescrita. Pastas anexadas ao workspace pelo próprio DSH (recursos de ambiente 0.4) aparecem como **Editável** apenas para conhecimento (o DSH as anexa por conta própria; o nível não é alterado aqui). O badge **Pastas do projeto · N** no cabeçalho da sessão mostra as pastas da sessão aberta (passe o cursor para ver caminhos e níveis) e abre esta aba.

Limitações conhecidas: os dois níveis dependem das raízes graváveis de tudo ou nada do DSH e das proteções próprias do plugin; portanto, `cd <folder> && …` no texto de um comando, um redirecionamento do shell ou `tee` para dentro da pasta, o acesso bruto ao sistema de arquivos via `cua_run_code` e o confinamento de processos do Windows não são impedidos em **Somente leitura**; ferramentas MCP ou de plugin desconhecidas ficam fora da proteção; sessões cujo host define um diretório de trabalho próprio não recebem nem permissões nem proteções.

## Skills

«Configurações → dsh-switchman → **Skills**» lista as skills dos diretórios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) — lidas direto do disco, então uma skill adicionada em qualquer lugar aparece na hora — mais as skills que o registro global resolve e as incluídas no dsh-switchman — todas descobertas automaticamente, nada é registrado à mão. Cada linha tem um interruptor: uma skill do sistema de arquivos é desligada escrevendo `disable-model-invocation` / `user-invocable` no seu próprio frontmatter (reativar restaura o que o arquivo tinha antes; um interruptor escrito à mão nunca é removido), uma skill incluída no dsh-switchman é alternada pelas configurações do plugin; o registro capta a mudança por conta própria, então ela vale sem reiniciar. **As skills incluídas no dsh-switchman são marcadas e só podem ser ligadas ou desligadas, nunca excluídas.** Uma skill que um plugin registra no registro global, ou que vive em um local somente leitura (um pacote, o bundle do app, `.system`), é listada com o motivo do bloqueio e não pode ser alterada aqui. As skills que um preset de agente adiciona por conta própria — seu diretório de skills incluído e os plugins dentro dele, como `office` ou `computer-use` — pertencem às sessões desse preset e não são listadas aqui.

Clique no nome de uma skill para ler sua descrição, quando usá-la, provedor, arquivo, quem pode invocá-la e o corpo. Uma skill sua (sob um diretório de skills em que você pode gravar) pode ser **editada** (descrição e corpo; toda outra chave do frontmatter fica como está) ou **excluída** (o botão pede um segundo clique) na própria linha. **Novas skills são criadas no formulário abaixo da lista**: um nome em letras minúsculas, dígitos e hífens simples, uma descrição e o corpo Markdown; é salva como `~/.dsh/skills/<nome>/SKILL.md` e sobe para a lista na hora. **Examinar de novo** relê o registro. Cada mudança é salva por conta própria e nunca deixa o salvamento da página pendente. Novas rotas sob `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## Servidores MCP

Configurações → dsh-switchman → aba **MCP** gerencia os servidores MCP do DSH: a mesma lista que o `mcp-manager` nativo possui (transportes stdio e streamable-HTTP, ambiente, cabeçalhos, tempos limite, carregamento de ferramentas), então os servidores continuam visíveis nas configurações nativas e continuam rodando quando outras abas são salvas. A aba salva por conta própria: seu botão **Salvar** grava apenas esta lista, edições não salvas nunca entram no salvamento da página e um ponto na aba as marca. **Testar** verifica um servidor direto do formulário sem salvá-lo (o rascunho é validado e iniciado; o resultado lista as ferramentas ou o motivo da falha), um servidor salvo pode ser **Reiniciado** no lugar e o distintivo de estado segue o estado ao vivo do gerenciador. Os nomes devem corresponder a `[A-Za-z0-9_-]{1,32}`; se ao salvar a lista tivesse mudado em outro lugar, um aviso de conflito mostra a lista atual em vez de sobrescrevê-la.

A aba começa com um **inventário de todos os servidores MCP que este perfil declara** — configuração do gerenciador, linhas `@deepseek-ai/dsh-mcp-manager/server` e servidores registrados por plugins —, cada um com sua origem e status ao vivo. Uma entrada de configuração é desativada, editada em um formulário em linha ou excluída a partir de sua linha; cada alteração é salva imediatamente por conta própria atrás da mesma barreira de conflito. Uma linha de servidor é editada aqui, mas desativada pelo seu próprio campo "disabled" e excluída apenas quando o perfil a inseriu; um servidor de um plugin é somente leitura aqui (testar e reiniciar funcionam, a entrada é gerenciada onde esse plugin é configurado). **Novos servidores são adicionados no formulário abaixo do bloco**: um cartão novo permanece ali até ser salvo e então sobe para o inventário, onde passa a ser editado. Um servidor conectado ou que passou no último teste exibe um visto verde após o nome e um com falha, um ponto de exclamação vermelho; **Examinar novamente** relê a lista imediatamente e informa ao lado do botão se deu certo.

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

**Épocas de compactação do host.** As referências de fold são ancoradas em ids de mensagens e hashes de conteúdo; quando o próprio host compacta o histórico reenviado, o livro inteiro envelhece de uma vez: nenhum bloco se localiza, a view retrocede silenciosamente ao histórico bruto (fail-open — o registro de decisões anota `view-applied applied=0`) e o plugin reancora sua linha de base de crescimento na view pós-compactação na requisição seguinte. A compactação do host é, assim, a camada de aparo de último recurso; os folds do plugin fazem o trabalho fino dentro de uma época do host. Alguns despachos entregam arrays de solicitação ou objetos de opções totalmente congelados (o laço de agente atual congela em profundidade as requisições montadas); para eles, o `injectView` informa o resultado no registro de decisões: `nothing-to-apply` (nenhum bloco de fold localizado — o histórico bruto É a view), `in-place`/`swapped` (a view dobrada seguiu com a requisição) ou `none` (havia um fold, mas o despacho congelado não podia carregá-lo — o histórico bruto segue pelo fio). **A substituição de superfície é o caminho de envio quando disponível** (`surfaceFold`, ativado por padrão): na fronteira serial `agent/turn-stopping` mais uma varredura de ociosidade, o plugin anexa o evento de medição shadow-price no estilo do host e UM replacement `user/message` carregando `surfaceOp {op:'replace', startSeq, endSeq}` com `sourceEventSeqs` cobrindo cada nó de superfície sombreado — o mesmo mecanismo que a própria compactação do host usa —, de modo que um fold confirmado chega ao fio a partir do nível de origem, despachos congelados incluídos. Enquanto os despachos recentes de uma sessão registram `none`, a view serve só para medição: o nível de água mede em vez disso a contagem relatada pelo provedor (o degrau force e a entrega automática continuam funcionando). Os folds só pausam quando o canal de superfície também está inutilizável — uma sonda de capacidade duradoura (sessão viva expondo `append`/`surface.nodes`, sem bloqueio de compactação aberto), nunca uma janela de recência, de modo que um reinício não congela mais o motor. O banner de aparo marca a linha com `wire=raw` apenas quando nenhum bloco de fold jamais enviou uma substituição de superfície, então uma sessão com um bloco já enviado fica em silêncio entre reinícios. Hosts sem o mecanismo de superfície (ou com a flag desligada) mantêm exatamente esse comportamento antigo.

**Como os folds preservam acertos de cache.** Cada fold repaga o prefixo uma vez; a meta é custo amortizado, não taxa de acerto perfeita. O motor faz valer o contrato de cache: folds são somente-acréscimo — a frontier só avança e a zona congelada nunca é editada de novo; a view é reconstruída de forma determinística a partir de (histórico, estado de folds), então o prefixo serializado fica idêntico byte a byte entre folds e o cache do provedor continua acertando; as fronteiras de fold jamais separam uma tool-call do assistant do seu resultado; as últimas `trimProtectedTail` mensagens ficam isentas; e tudo falha aberto — um erro interno degrada a pass-through, nunca a uma requisição quebrada.

**Arbitragem da compactação (removida em 1.11.16).** A arbitragem em nível de preset com `auto: false` silenciava a compactação automática do DSH para que o trim permanecesse o único trimmer semântico. Desde 1.11.16 o bundle não modifica nenhum preset, então a compactação automática do DSH (linha de pressão entre passos, retry por overflow, compactação ao trocar de modelo) volta como rede de segurança de fábrica atrás da escada de dobra do trim, mais precoce e determinística; a camada de trim já defende as epoch de compactação do host (re-ancora sua base após uma compactação e pausa a dobra sob um cadeado de compactação aberto). O `/compact` manual continua funcionando, e a entrega do degrau force (que empresta justamente esse caminho manual) fica intacta.

**A escada (v1.11): dobra em níveis T1/T2/T3.** Cada fold de um intervalo bruto produz um bloco T1. Quando os próprios resumos T1 se acumulam (≥8000 tokens de massa de resumo em ≥3 blocos), o motor os destila em UM único bloco T2; os T2 se condensam num T3 do mesmo jeito — sessões de um mês deixam de derivar para cima, porque o piso dobrado para de crescer a cada fold. Blocos consumidos se desativam (nunca são apagados), então a cobertura continua expressável e o livro-razão continua inspecionável. A destilação passa pelo mesmo modelo secundário, numa cadência própria de 120 s, com porta de massa para continuar rara (cada destilação reescreve o fio a partir de sua âncora — as portas de massa mantêm esse custo raro de propósito).

**Nada vaza para o modelo.** O motor nunca diz ao modelo da sessão um nível de água, uma porcentagem de preenchimento, um tamanho de janela ou um número de crescimento — o julgamento fica ancorado na tarefa (um modelo que ouve “você está em 20%” se ancora em “parece saudável” e se recusa a dobrar). O que o modelo PODE ver, sob demanda, é `ctx_trim_status`: intervalos concretos comprimíveis com seus tamanhos reais. Toda a medição vive em `decisions.log` e no badge da página de configurações — canais humanos. O aviso de pressão do modo advisory é a exceção deliberada: no modo `advisory` o modelo conduz o fold, então o motor de fato lhe diz a pressão e a linha de fold, pelo canal explícito de instruções.

**Herança de fork.** Uma sessão forkada (fork de subagente) herda o estado de folds do pai por cópia-no-fork — mas só quando o estado do pai existe e o histórico do filho realmente resolve a frontier do pai; senão o filho começa limpo. Uma herança por filho, idempotente entre reinícios.

**O banner de níveis lê a view.** O banner de níveis informa a contagem de tokens da view de saída (o que o modelo de fato vê depois da dobra) em vez da soma armazenada — uma sessão muito dobrada não crava mais o nível no degrau hard.

## Como funciona

- A metade Host (`index.js` + `host/`) injeta as seções byte-estáveis do system prompt (idiomas / faixas / protocolo do nível de água / equipe) mais a linha de nível de água ao vivo pelo snapshot de runtime-context do final (um canal que acrescenta em vez de reescrever o cabeçalho do prompt, então o cache de prompt do provedor fica intacto), além da dupla trava de orçamento de leitura + enforce e os quatro comandos slash (o trio ctx mais `/vision`). Toda configuração salva já vale na montagem do prompt seguinte, sem reinício. Em sessões PTC (chamadas programáticas de ferramentas), o guard PTC é renderizado como seção final e repete que toda ferramenta nomeada deve ser invocada dentro de um programa `run_code` (`await tools.name(args)`), tornando bem menos prováveis as rejeições `unknown tool` quando doutrinas ou catálogos de skills nomeiam ferramentas diretamente (uma mitigação em nível de prompt, não uma garantia rígida).
- A metade Client (`client.js`) renderiza a página de configurações, o badge ⚡ e o identificador ◇ do modelo no cabeçalho da sessão e o aviso dinâmico durante o handover; os snapshots de configuração são lidos e gravados pela família de rotas Host.
- A entrada “Switchman” (o nome se localiza conforme o idioma da interface) na barra lateral da página inicial abre com um clique esta mesma página de configuração como painel central; a entrada nas configurações permanece.
- O `cordis.patch.yml` é apenas de inserção desde 1.11.16: o bundle não modifica nenhum preset de fábrica — a doutrina self-first é injetada em tempo de execução como uma seção estática do system prompt (`switchman:doctrine`, ordem 10200, o slot que o persona suffix ocupava), alcançando todas as sessões, presets personalizados incluídos, e um upgrade do DSH nunca mais pode quebrar a criação de sessões. As ferramentas Agent Teams em si vêm do bundle de fábrica e são habilitadas automaticamente ao ligar o modo equipe.

## Manutenção

- Desde 1.11.16 não há nada a ressincronizar depois de um upgrade do DSH: o bundle não carrega overrides de preset, então mudanças nos presets de fábrica não podem quebrá-lo (a manutenção anterior a 1.11.16 — ressincronizar as listas replicadas após cada mudança de preset — se aposenta com elas).
- As linhas de protocolo (todas as tags `[SWITCHMAN:*]`: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) ficam deliberadamente em inglês e estáveis a byte — não as localize.
- `npm pack --dry-run` deve continuar na forma auditada (89 arquivos / ~771 kB empacotados, ~2,4 MB descompactado na 1.16.0). `docs/` fica de fora do pacote (não entra em `package.json files`), enquanto os 11 arquivos README (o inglês mais as 10 traduções `README.*`) sempre são publicados pelo npm.
- **Zero dependências em tempo de execução — um invariante rígido.** Os pacotes do plano host (`@deepseek-ai/schemastery`, cordis, …) são declarados apenas como `peerDependencies`, e o DSH em execução os satisfaz a partir da própria cópia. Uma entrada `dependencies` comum é instalada fisicamente no espaço de trabalho do perfil (`<profile>/node_modules/…`), onde encobre a cópia do host para qualquer outro plugin residente no perfil — foi exatamente isso que derrubou o mercado de plugins do dshmarket enquanto a 1.7.0 carregava schemastery como dependência (duas instâncias de schemastery num processo; os esquemas do mercado deixaram de bater com os do host). `scripts/validate.mjs` falha se uma entrada `dependencies` reaparecer, então instalar, atualizar ou remover o dsh-switchman nunca toca no que o dshmarket ou qualquer outro bundle da comunidade resolve em tempo de execução.

## Agradecimentos

O design de dobra em níveis (T1/T2/T3) foi inspirado no [billion-context](https://github.com/ranxianglei/billion-context) — obrigado por tornar a ideia de código aberto.

## Downloads

Todos os downloads do npm desde a primeira publicação, acumulados — desenhados a partir da [API oficial de downloads do npm](https://api.npmjs.org/) e atualizados diariamente pelo GitHub Actions ([script do gráfico](scripts/downloads-chart.mjs)):

![Downloads acumulados do npm para dsh-switchman](docs/assets/downloads.svg)

## License

MIT
