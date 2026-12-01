# Maintainer: serainox420 <serainox@gmail.com>
pkgname=sernicord-git
_pkgname=sernicord
pkgver=1.4.0.r0.g0000000
pkgrel=1
pkgdesc="Sernicord ~ A Better Vencord+ for devs & serniks: isolated Discord mod sideloader with power-user plugins"
arch=('any')
url="https://github.com/Szmelc-INC/Sernicord"
license=('GPL-3.0-or-later')
depends=('bash' 'git' 'nodejs' 'pnpm' 'rsync' 'python' 'curl' 'tar' 'gzip')
makedepends=('git')
optdepends=('ffmpeg: MediaForge transcoding and probing'
            'sox: MediaForge audio tools'
            'yt-dlp: MediaForge downloads'
            'mpv: MediaForge playback control'
            'vlc: MediaForge playback control'
            'zip: zip archives'
            'unzip: zip extraction')
provides=("$_pkgname")
conflicts=("$_pkgname")
options=('!debug' '!strip')
# Not named "sernicord": makepkg run inside a checkout (SAUR does that) would
# try to clone over the script of the same name.
source=("$_pkgname-src::git+$url.git")
sha256sums=('SKIP')

pkgver() {
    cd "$_pkgname-src"
    local ver
    ver=$(sed -n 's/^VERSION="\(.*\)"/\1/p' sernicord)
    printf '%s.r%s.g%s' "$ver" "$(git rev-list --count HEAD)" "$(git rev-parse --short HEAD)"
}

package() {
    cd "$_pkgname-src"
    local share="$pkgdir/usr/share/$_pkgname"

    install -dm755 "$share"
    cp -r --no-preserve=ownership plugins scripts configs completions "$share/"
    install -Dm755 sernicord "$share/sernicord"
    install -Dm755 dev.sh "$share/dev.sh"
    install -Dm644 .env.example "$share/.env.example"
    install -Dm644 .gitignore "$share/.gitignore"

    install -dm755 "$pkgdir/usr/bin"
    sed "s|@SHARE@|/usr/share/$_pkgname|" packaging/sernicord-wrapper > "$pkgdir/usr/bin/sernicord"
    chmod 755 "$pkgdir/usr/bin/sernicord"

    install -Dm644 completions/sernicord.bash "$pkgdir/usr/share/bash-completion/completions/sernicord"
    install -Dm644 completions/_sernicord "$pkgdir/usr/share/zsh/site-functions/_sernicord"
    install -Dm644 completions/sernicord.fish "$pkgdir/usr/share/fish/vendor_completions.d/sernicord.fish"

    install -Dm644 README.md "$pkgdir/usr/share/doc/$_pkgname/README.md"
    install -Dm644 plugins/README.md "$pkgdir/usr/share/doc/$_pkgname/plugins.md"
    install -Dm644 LICENSE "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
}
