package me.aosa.connect.web;

import java.net.InetAddress;

public final class IpAddresses {

    private IpAddresses() {
    }

    public static boolean isPrivate(String address) {
        if (address == null || address.isBlank()) {
            return false;
        }

        InetAddress literal;
        try {
            literal = InetAddress.ofLiteral(address.trim());
        } catch (IllegalArgumentException exception) {
            return false;
        }

        byte[] bytes = literal.getAddress();
        if (bytes.length == 4) {
            return isPrivateIpv4(bytes);
        }
        if (bytes.length == 16) {
            if (isIpv4Mapped(bytes)) {
                return isPrivateIpv4(new byte[] {bytes[12], bytes[13], bytes[14], bytes[15]});
            }
            if (isIpv6Loopback(bytes)) {
                return true;
            }
            int first = bytes[0] & 0xff;
            if ((first & 0xfe) == 0xfc) {
                return true;
            }
            return first == 0xfe && (bytes[1] & 0xc0) == 0x80;
        }
        return false;
    }

    private static boolean isPrivateIpv4(byte[] bytes) {
        int first = bytes[0] & 0xff;
        int second = bytes[1] & 0xff;
        return first == 10
            || first == 127
            || (first == 172 && second >= 16 && second <= 31)
            || (first == 192 && second == 168)
            || (first == 169 && second == 254)
            || (first == 100 && second >= 64 && second <= 127);
    }

    private static boolean isIpv4Mapped(byte[] bytes) {
        for (int i = 0; i < 10; i++) {
            if (bytes[i] != 0) {
                return false;
            }
        }
        return (bytes[10] & 0xff) == 0xff && (bytes[11] & 0xff) == 0xff;
    }

    private static boolean isIpv6Loopback(byte[] bytes) {
        for (int i = 0; i < 15; i++) {
            if (bytes[i] != 0) {
                return false;
            }
        }
        return bytes[15] == 1;
    }
}
