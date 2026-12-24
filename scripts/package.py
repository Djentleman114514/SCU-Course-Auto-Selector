"""将已经构建的浏览器扩展打包，发布时校验 Git 标签与扩展版本。"""
import argparse
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", help="发布标签，例如 v2.0.0")
    args = parser.parse_args()
    folder = Path(__file__).resolve().parents[1] / "dist" / "SCU-Course-Assistant"
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error(f"扩展版本应为三段数字，当前为 {version}")
    if args.tag is not None and args.tag != f"v{version}":
        parser.error(f"标签 {args.tag} 与扩展版本不一致，应为 v{version}")

    # 仅打包运行所需的文件，避免把本地调试文件或旧构建产物一起发布。
    names = {"manifest.json", "LICENSE", "安装说明.txt", *manifest["icons"].values(),
             manifest["action"]["default_popup"], "popup.js"}
    for script in manifest["content_scripts"]:
        names.update(script["js"])
    files = [folder / name for name in sorted(names)]
    for file in files:
        if folder.resolve() not in file.resolve().parents or not file.is_file() or not file.stat().st_size:
            parser.error(f"缺少或无法打包扩展文件 {file}")

    package = folder.with_suffix(".zip")
    with ZipFile(package, "w", compression=ZIP_DEFLATED) as archive:
        for file in files:
            archive.write(file, file.relative_to(folder.parent))
    with ZipFile(package) as archive:
        bad = archive.testzip()
        if bad:
            parser.error(f"ZIP 校验失败 {bad}")
    print(f"已构建 v{version} · {package}")


if __name__ == "__main__":
    main()
