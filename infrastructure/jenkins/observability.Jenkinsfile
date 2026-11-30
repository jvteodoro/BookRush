pipeline {
  agent any

  parameters {
    string(name: 'BRANCH', defaultValue: 'main', description: 'Branch da stack de observabilidade.')
    string(name: 'GRAFANA_ADMIN_CREDENTIAL_ID', defaultValue: 'observability-grafana-admin-password', description: 'Jenkins Secret text da senha local de recuperação do Grafana.')
    string(name: 'POSTGRES_EXPORTER_CREDENTIAL_ID', defaultValue: 'observability-postgres-exporter-dsn', description: 'Jenkins Secret text com DSN read-only do postgres-exporter.')
    booleanParam(name: 'DEPLOY', defaultValue: false, description: 'Implantar a stack no Compose de produção.')
  }

  options {
    timestamps()
    disableConcurrentBuilds()
    skipDefaultCheckout()
    timeout(time: 30, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  stages {
    stage('Checkout') {
      steps {
        script {
          env.SELECTED_BRANCH = params.BRANCH.trim()
          sh 'git check-ref-format --branch "$SELECTED_BRANCH"'
          deleteDir()
          def revision = checkout([$class: 'GitSCM',
            branches: [[name: "refs/remotes/origin/${env.SELECTED_BRANCH}"]],
            userRemoteConfigs: [[url: 'https://github.com/jvteodoro/BookRush.git']]])
          env.GIT_COMMIT = revision.GIT_COMMIT
          currentBuild.description = "${env.SELECTED_BRANCH} @ ${env.GIT_COMMIT.take(7)}"
        }
      }
    }

    stage('Validar') {
      steps {
        sh 'bash scripts/validate-observability-compose.sh'
        sh 'bash -n infrastructure/jenkins/deploy-observability.sh scripts/test-observability-stack.sh'
      }
    }

    stage('Deploy Compose') {
      when { expression { return params.DEPLOY } }
      steps {
        withCredentials([
          string(credentialsId: params.GRAFANA_ADMIN_CREDENTIAL_ID, variable: 'OBS_GRAFANA_ADMIN_PASSWORD'),
          string(credentialsId: params.POSTGRES_EXPORTER_CREDENTIAL_ID, variable: 'OBS_POSTGRES_EXPORTER_DATA_SOURCE_NAME')
        ]) {
          sh '''#!/usr/bin/env bash
            set -Eeuo pipefail
            set +x
            umask 077
            # Reporting role values live in the protected application env, as the deploy reads them.
            reporting_user="$(awk -F= '$1 == "OBS_GRAFANA_REPORTING_USER" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env)"
            reporting_password="$(awk -F= '$1 == "OBS_GRAFANA_REPORTING_PASSWORD" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env)"
            postgres_db="$(awk -F= '$1 == "POSTGRES_DB" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env)"
            [[ -n "$reporting_user" && -n "$reporting_password" && -n "$postgres_db" ]] || { echo 'Variáveis do Grafana (reporting) ausentes no ambiente protegido.' >&2; exit 2; }
            # The Grafana OIDC secret is read live from Keycloak, the single source, never copied elsewhere.
            keycloak_admin_user="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_USER" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env)"
            keycloak_admin_password="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env)"
            keycloak_admin_user="${keycloak_admin_user:-admin}"
            OBS_GRAFANA_OIDC_CLIENT_SECRET="$(docker run --rm -i --network bookrush_bookrush \
              -e KEYCLOAK_URL=http://keycloak:8080 \
              -e KEYCLOAK_REALM=bookrush-platform \
              -e KEYCLOAK_CLIENT_ID=bookrush-grafana \
              -e KEYCLOAK_USER="$keycloak_admin_user" \
              -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
              python:3.12-slim python3 - < infrastructure/keycloak/read-client-secret.py)"
            [[ -n "$OBS_GRAFANA_OIDC_CLIENT_SECRET" ]] || { echo 'Segredo do cliente bookrush-grafana não lido do Keycloak.' >&2; exit 2; }
            env_file="$(mktemp /tmp/bookrush-observability-env.XXXXXX)"
            trap 'rm -f "$env_file"' EXIT
            printf '%s\\n' \\
              "OBS_GRAFANA_ADMIN_PASSWORD=$OBS_GRAFANA_ADMIN_PASSWORD" \\
              "OBS_GRAFANA_REPORTING_USER=$reporting_user" \\
              "OBS_GRAFANA_REPORTING_PASSWORD=$reporting_password" \\
              "POSTGRES_DB=$postgres_db" \\
              "OBS_POSTGRES_EXPORTER_DATA_SOURCE_NAME=$OBS_POSTGRES_EXPORTER_DATA_SOURCE_NAME" \\
              "OBS_GRAFANA_OIDC_ENABLED=true" \\
              "OBS_GRAFANA_OIDC_CLIENT_ID=bookrush-grafana" \\
              "OBS_GRAFANA_OIDC_CLIENT_SECRET=$OBS_GRAFANA_OIDC_CLIENT_SECRET" \\
              "OBS_GRAFANA_ROOT_URL=https://grafana-bookrush.jteodoro.tec.br/" \\
              "OBS_CONFIG_VOLUME=bookrush-observability-config" \\
              "BOOKRUSH_NETWORK_NAME=bookrush_bookrush" > "$env_file"
            OBSERVABILITY_ENV_FILE="$env_file" bash infrastructure/jenkins/deploy-observability.sh
          '''
        }
      }
    }
  }
}
