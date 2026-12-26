#!/bin/bash
# スマホ・PC に入れる家計簿を、自分の AWS アカウントに置く。直したあとに実行し直すと更新になる
#   aws/deploy.sh                      最初に aws login か aws configure で、AWS にログインしておく
#   BUDGET_EMAIL=<メール> aws/deploy.sh  費用が出たときに知らせてもらう（知らせるだけで、請求は止まらない）
# 家計簿のデータ（data.json）は送らない
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_PAGER="" AWS_DEFAULT_REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-ap-northeast-1}}"
STACK="${STACK:-kakeibo}"
command -v aws >/dev/null || { echo "AWS CLI が要ります: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html"; exit 1; }
WHO="$(aws sts get-caller-identity --query Account --output text)" || { echo "先に AWS にログインしてください"; exit 1; }
# 変数のすぐ後ろに全角文字が続くときは ${} で囲む（Mac の bash 3.2 は、全角文字を変数名の続きと読むことがある）
echo "AWS アカウント ${WHO}（${AWS_DEFAULT_REGION}）の ${STACK} に置きます"
if [ -t 0 ]; then read -r -p "よろしければ y: " A; [ "$A" = y ] || exit 1; fi

echo "1/4 アプリを組み立てる"; python3 build_app.py
echo "2/4 AWS の設定を作る（初回は数分かかる）"
aws cloudformation deploy --stack-name "$STACK" --template-file aws/template.yaml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  ${BUDGET_EMAIL:+--parameter-overrides "BudgetEmail=$BUDGET_EMAIL"}
out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET="$(out Bucket)"; SYNC="$(out SyncFunction)"; RATES="$(out RatesFunction)"
for V in "$BUCKET" "$SYNC" "$RATES"; do [ -n "$V" ] && [ "$V" != None ] || { echo "AWS の設定を読み取れませんでした"; exit 1; }; done

echo "3/4 サーバの処理を入れる"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
python3 - "$TMP" <<'PY'
import sys, zipfile
for name, files in {"sync": ["aws/sync_api.py"], "rates": ["aws/rates_job.py", "deduction_fetch.py", "payroll_fetch.py", "sheet_reader.py", "pdf_text.py"]}.items():
    with zipfile.ZipFile(f"{sys.argv[1]}/{name}.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            z.write(f, f.rsplit("/", 1)[-1])
PY
for F in "$SYNC=sync" "$RATES=rates"; do
  aws lambda update-function-code --function-name "${F%%=*}" --zip-file "fileb://$TMP/${F##*=}.zip" >/dev/null
  aws lambda wait function-updated-v2 --function-name "${F%%=*}"
done

echo "4/4 アプリのファイルを置く"
# sw.js（新しい版の目印）は、ほかのファイルがそろってから最後に置く。rates.json は AWS 側で更新しているので上書きしない
C="no-cache"
aws s3 sync dist "s3://$BUCKET/app" --delete --cache-control "$C" --exclude sw.js --exclude rates.json --exclude manifest.webmanifest --only-show-errors
aws s3 cp dist/manifest.webmanifest "s3://$BUCKET/app/manifest.webmanifest" --content-type application/manifest+json --cache-control "$C" --only-show-errors
aws s3api head-object --bucket "$BUCKET" --key app/rates.json >/dev/null 2>&1 || \
  aws s3 cp dist/rates.json "s3://$BUCKET/app/rates.json" --content-type "application/json; charset=utf-8" --cache-control "$C" --only-show-errors
aws s3 cp dist/sw.js "s3://$BUCKET/app/sw.js" --content-type text/javascript --cache-control "$C" --only-show-errors
echo; echo "できました。スマホと PC で開いてインストールしてください:"; out Url
