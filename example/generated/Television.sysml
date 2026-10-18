package Television {
    part def TV {
        part power : Power;
        part standby : Standby [0..1];
        part screen : Screen;
    }

    part def Power; // requires standby
    part def Standby;
    part def Screen {
        part hd : Hd [0..1];
        part uhdp : Uhdp [0..1];
    }

    part def Hd;
    part def Uhdp; // excludes hd
}
