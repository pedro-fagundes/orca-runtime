Configure o Runtime a partir da raiz do checkout de Aurora (feat/cotacao).

Verifique o caminho, o commit e os arquivos de origem. Leia as instruções existentes, identifique scripts Node ou Python e revise o Compose. Não copie valores de credenciais, arquivos .env ou tokens para a configuração.

Compare os modelos abaixo com o projeto real. Gere o diff mínimo. Preserve blocos alheios em AGENTS.md e receitas locais. Em caso de conflito, mostre as alternativas. Aplique somente a configuração revisada. Não inicie aplicações durante a configuração.

Os formatos e o bridge pertencem à proposta do Runtime. Não suponha comandos instalados. Valide o JSON ao terminar.

.orca/runtime.json

{
  "schemaVersion": 1,
  "project": "Aurora",
  "repository": "aurora",
  "root": ".",
  "worktree": "current",
  "defaults": {
    "recipe": "api",
    "environment": "Develop remoto",
    "database": "remote"
  },
  "profiles": {
    "aws": "full",
    "database": "db"
  },
  "policy": {
    "strictExpiry": true,
    "onExpiry": "stop-dependents",
    "resume": "manual",
    "preserveSharedVolumes": true
  },
  "recipes": [
    {
      "id": "api",
      "cwd": ".",
      "source": "package.json",
      "runtime": "Node.js",
      "version": "22.16.0",
      "executable": "npm",
      "args": [
        "run",
        "dev:api"
      ],
      "port": {
        "preferred": 3000,
        "policy": "next-available"
      },
      "readiness": {
        "http": "/health",
        "status": 200
      },
      "dependencies": []
    },
    {
      "id": "web",
      "cwd": ".",
      "source": "package.json",
      "runtime": "Node.js",
      "version": "22.16.0",
      "executable": "npm",
      "args": [
        "run",
        "dev:web"
      ],
      "port": {
        "preferred": 5173,
        "policy": "next-available"
      },
      "readiness": {
        "http": "/health",
        "status": 200
      },
      "dependencies": [
        "api"
      ]
    },
    {
      "id": "jobs",
      "cwd": ".",
      "source": "package.json",
      "runtime": "Node.js",
      "version": "22.16.0",
      "executable": "npm",
      "args": [
        "run",
        "jobs"
      ],
      "port": null,
      "readiness": {
        "process": "ready"
      },
      "dependencies": []
    },
    {
      "id": "tests",
      "cwd": ".",
      "source": "package.json",
      "runtime": "Node.js",
      "version": "22.16.0",
      "executable": "npm",
      "args": [
        "run",
        "test:watch"
      ],
      "port": null,
      "readiness": {
        "process": "ready"
      },
      "dependencies": []
    }
  ]
}

AGENTS.md

## Runtime · Aurora

Leia .orca/runtime.json a partir da raiz deste checkout. Confira branch, commit e caminho antes de iniciar.

Selecione uma receita cadastrada. A padrão é api no ambiente Develop remoto. Use somente as referências de perfil deste contexto.

Consulte o inventário e valide as dependências. Se o bridge Runtime estiver disponível, envie startRecipe com o worktree atual, a receita e a origem IA. Registre o runId. Sem integração, reporte a pendência e não inicie serviços por fora.

Não leia nem imprima segredos. Nunca use um perfil global como alternativa. Ao expirar um acesso, aguarde a renovação e uma retomada explícita.

Confirme a prontidão e o dono da porta. Encerre apenas as execuções criadas por esta tarefa. Preserve processos externos e volumes compartilhados.
