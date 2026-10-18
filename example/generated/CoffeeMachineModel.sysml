package CoffeeMachineModel {
    part def CoffeeMachine {
        part grinder : Grinder;
        part milkSystem : MilkSystem [0..1];
        part waterTank : WaterTank;
    }

    part def Grinder;
    part def MilkSystem;
    part def WaterTank;
}
