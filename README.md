# Runtime para Orca

Painel interativo em português para explorar o gerenciamento de aplicações Node.js e Python dentro da barra lateral do Orca. A versão 0.1.0 é uma demonstração com dados fictícios. Projeto comunitário independente de pedro-fagundes.

## Instalação

Use o Orca 1.4.291 ou uma versão posterior. Em **Settings → Plugins**, ative os plugins e procure **Runtime** pelo autor **pedro-fagundes** no catálogo comunitário.

Para instalar a versão marcada diretamente pelo Git, abra **Add plugin → From a Git URL…** e informe a URL abaixo. Confira versão e revisão, escolha **Install** e abra **Runtime** na barra lateral direita.

```text
https://github.com/pedro-fagundes/orca-runtime#v0.1.0
```

O HTML compilado acompanha a versão. Cada instalação funciona de forma independente, sem servidor web, instalação de pacotes ou login na AWS.

## Experimentos

- **Acessos separados** permite comparar os prazos de AWS e banco. Avance cinco minutos e observe quais serviços param. Atualize a credencial de exemplo e inicie novamente.
- **Configuração por IA** simula a descoberta de receitas na raiz do checkout. Revise as alterações propostas em `.orca/runtime.json` e `AGENTS.md`. Aplique a configuração em memória e inicie uma receita pela IA.
- **Porta ocupada** mostra o processo responsável e sugere outra porta sem interrompê-lo.
- **Sem vínculo** permite associar um processo observado ao projeto sem conceder controle sobre ele.

O menu **Demonstração** oferece 15 cenários e restaura os dados iniciais. A região de detalhes reúne processos, dependências, logs e eventos.

## Limites da versão

O painel usa o modo `sandboxed-ui`, sem worker e sem capacidades de acesso ao sistema. As execuções, os perfis, os túneis e a descoberta de arquivos são simulados pelo `MockRuntimeBridge`. Nenhum serviço real é iniciado, monitorado ou interrompido. Use apenas as credenciais fictícias fornecidas pela interface.

O relógio pertence à sessão da demonstração. Um supervisor nativo independente será necessário para aplicar prazos aos processos de cada Mac com o Orca fechado. A distribuição do plugin não sincroniza serviços, arquivos ou credenciais entre máquinas.

## Desenvolvimento

Use Node.js 24 e npm para reconstruir o painel. Execute na raiz do repositório.

```sh
npm ci
npm test
npm run build
orca plugin validate .
orca plugin inspect .
```

Em **Settings → Plugins → ⋯ → Development folders…**, selecione a pasta do manifesto para testar a cópia de desenvolvimento. Remova essa pasta ao testar a distribuição.

O contrato TypeScript está em `src/model.ts`. O motor de simulação fica em `src/bridge.ts`, e a configuração por checkout em `src/agent-config.ts`. A interface usa React, Vite, Tailwind CSS, Radix, Lucide e Zustand. Os avisos das dependências acompanham o HTML em `panel/THIRD_PARTY.md`.

## Manutenção

Para publicar uma atualização, incremente a versão do manifesto e do pacote, reconstrua o painel e execute os testes e a validação do Orca. Inclua `panel/index.html` e os avisos atualizados no commit. Publique uma tag nova correspondente à versão. Preserve as tags anteriores.

[Guia de plugins do Orca](https://orca.dev/docs/plugins/overview) · [Critérios de listagem](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md)
