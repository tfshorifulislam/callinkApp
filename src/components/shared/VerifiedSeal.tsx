import { BadgeCheck } from "lucide-react-native";
import { memo } from "react";

import { useTheme } from "@/hooks/use-theme";

type VerifiedSealProps = {
  size?: number;
  style?: any;
};

export const VerifiedSeal = memo(function VerifiedSeal({
  size = 16,
  style,
}: VerifiedSealProps) {
  const theme = useTheme();
  return (
    <BadgeCheck
      accessibilityLabel="Verified profile"
      size={size}
      color={theme.primary}
      style={style}
    />
  );
});